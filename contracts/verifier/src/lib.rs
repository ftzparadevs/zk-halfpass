#![no_std]
//! HalfPass: Groth16 (BLS12-381) verifier + anonymous half-price ticket claims.
//!
//! `verify_proof` / `verify_proof_embedded` are the Caatinga scaffold entrypoints
//! (used by `ctg zk invoke`). `claim` is the application: it accepts a proof only
//! against the VK compiled into this contract (`ctg zk build --embed-vk`), pins
//! every public signal to on-chain state, and burns the nullifier.
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::{
        Bls12381Fr as Fr, Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine,
    },
    vec, Address, BytesN, Env, Vec, U256,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Groth16Error {
    MalformedVerifyingKey = 0,
    AdminNotSet = 1,
    RootNotSet = 2,
    UnknownEvent = 3,
    WrongRoot = 4,
    WrongCutoff = 5,
    AlreadyClaimed = 6,
    InvalidProof = 7,
    WrongSignalCount = 8,
}

#[derive(Clone)]
#[contracttype]
enum DataKey {
    Admin,
    Root,
    Event(U256),
    Nullifier(U256),
    Claims(U256),
}

#[derive(Clone)]
#[contracttype]
pub struct VerificationKey {
    pub alpha: G1Affine,
    pub beta: G2Affine,
    pub gamma: G2Affine,
    pub delta: G2Affine,
    pub ic: Vec<G1Affine>,
}

#[derive(Clone)]
#[contracttype]
pub struct Proof {
    pub a: G1Affine,
    pub b: G2Affine,
    pub c: G1Affine,
}

#[contractevent]
pub struct RootUpdated {
    pub root: U256,
}

#[contractevent]
pub struct EventCreated {
    #[topic]
    pub event_id: u32,
    pub cutoff: u32,
}

/// Public claim log: no personal data, only the nullifier and the issuer root
/// the proof was checked against. Indexers rebuild the claim registry from it.
#[contractevent]
pub struct Claimed {
    #[topic]
    pub event_id: u32,
    pub nullifier: U256,
    pub root: U256,
}

// Public signal layout, fixed by circuits/main.circom.
const SIG_NULLIFIER: u32 = 0;
const SIG_ROOT: u32 = 1;
const SIG_EVENT: u32 = 2;
const SIG_CUTOFF: u32 = 3;
const SIG_COUNT: u32 = 4;

// ~1 year at 5s ledgers; archived entries stay restorable, so a replay after
// expiry still hits the stored nullifier once restored.
const NULLIFIER_TTL: u32 = 6_312_000;

/// Bumped on every release so `ctg upgrade` is observable on-chain.
const VERSION: u32 = 2;

#[contract]
pub struct Groth16Verifier;

#[contractimpl]
impl Groth16Verifier {
    /// Stores the account allowed to call `upgrade` and manage roots/events.
    /// Caatinga passes the deploying identity via `deployArgs: { admin: "${source.address}" }`.
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    pub fn version() -> u32 {
        VERSION
    }

    pub fn admin(env: Env) -> Result<Address, Groth16Error> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Groth16Error::AdminNotSet)
    }

    /// Replaces the contract WASM in place, keeping the contract ID.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), Groth16Error> {
        Self::admin(env.clone())?.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }

    // ---- issuer / organizer administration -------------------------------

    /// Publishes the issuer's credential Merkle root (re-issue = new root).
    pub fn set_root(env: Env, root: U256) -> Result<(), Groth16Error> {
        Self::admin(env.clone())?.require_auth();
        env.storage().instance().set(&DataKey::Root, &root);
        RootUpdated { root }.publish(&env);
        Ok(())
    }

    pub fn root(env: Env) -> Option<U256> {
        env.storage().instance().get(&DataKey::Root)
    }

    /// Registers an event. `cutoff` (YYYYMMDD) = event date minus 60 years:
    /// seniors must be born on or before it. Students are eligible regardless.
    pub fn create_event(env: Env, event_id: u32, cutoff: u32) -> Result<(), Groth16Error> {
        Self::admin(env.clone())?.require_auth();
        env.storage()
            .persistent()
            .set(&DataKey::Event(U256::from_u32(&env, event_id)), &cutoff);
        EventCreated { event_id, cutoff }.publish(&env);
        Ok(())
    }

    pub fn event_cutoff(env: Env, event_id: u32) -> Option<u32> {
        env.storage()
            .persistent()
            .get(&DataKey::Event(U256::from_u32(&env, event_id)))
    }

    /// Number of accepted claims for an event.
    pub fn claims(env: Env, event_id: u32) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::Claims(U256::from_u32(&env, event_id)))
            .unwrap_or(0)
    }

    pub fn is_claimed(env: Env, nullifier: U256) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Nullifier(Fr::from_u256(nullifier).to_u256()))
    }

    // ---- application ------------------------------------------------------

    /// Redeems a half-price entitlement for one event. Returns the nullifier.
    /// Cheap state checks run before the pairing so bad calls fail fast.
    pub fn claim(env: Env, proof: Proof, pub_signals: Vec<Fr>) -> Result<U256, Groth16Error> {
        if pub_signals.len() != SIG_COUNT {
            return Err(Groth16Error::WrongSignalCount);
        }
        // Fr is canonical (reduced mod r by the SDK), so `x` and `x + r`
        // compare equal here: no nullifier malleability.
        let sig = |i: u32| pub_signals.get(i).unwrap().to_u256();

        let root: U256 = Self::root(env.clone()).ok_or(Groth16Error::RootNotSet)?;
        if sig(SIG_ROOT) != root {
            return Err(Groth16Error::WrongRoot);
        }

        let event_key = sig(SIG_EVENT);
        let cutoff: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::Event(event_key.clone()))
            .ok_or(Groth16Error::UnknownEvent)?;
        if sig(SIG_CUTOFF) != U256::from_u32(&env, cutoff) {
            return Err(Groth16Error::WrongCutoff);
        }

        let nullifier = sig(SIG_NULLIFIER);
        let nkey = DataKey::Nullifier(nullifier.clone());
        if env.storage().persistent().has(&nkey) {
            return Err(Groth16Error::AlreadyClaimed);
        }

        if !Self::verify_proof_embedded(env.clone(), proof, pub_signals.clone())? {
            return Err(Groth16Error::InvalidProof);
        }

        env.storage().persistent().set(&nkey, &true);
        env.storage()
            .persistent()
            .extend_ttl(&nkey, NULLIFIER_TTL, NULLIFIER_TTL);
        let ckey = DataKey::Claims(event_key.clone());
        let count: u32 = env.storage().persistent().get(&ckey).unwrap_or(0);
        env.storage().persistent().set(&ckey, &(count + 1));
        env.storage()
            .persistent()
            .extend_ttl(&ckey, NULLIFIER_TTL, NULLIFIER_TTL);
        // event_key came from a registered u32 id, so it fits.
        let event_id = event_key.to_u128().unwrap() as u32;
        Claimed {
            event_id,
            nullifier: nullifier.clone(),
            root,
        }
        .publish(&env);
        Ok(nullifier)
    }

    // ---- Caatinga scaffold verifier entrypoints --------------------------

    /// Pure math helper: verifies against a caller-supplied VK. It is NOT an
    /// authorization primitive (anyone can craft a VK that accepts anything);
    /// `claim` therefore only uses the embedded VK.
    pub fn verify_proof(
        env: Env,
        vk: VerificationKey,
        proof: Proof,
        pub_signals: Vec<Fr>,
    ) -> Result<bool, Groth16Error> {
        Self::verify_with_vk(env, vk, proof, pub_signals)
    }

    /// Verifies with the VK baked in by `ctg zk build --embed-vk` (src/vk.rs).
    pub fn verify_proof_embedded(
        env: Env,
        proof: Proof,
        pub_signals: Vec<Fr>,
    ) -> Result<bool, Groth16Error> {
        let (alpha, beta, gamma, delta, ic) = vk::embedded_vk(&env);
        let vk = VerificationKey {
            alpha,
            beta,
            gamma,
            delta,
            ic,
        };
        Self::verify_with_vk(env, vk, proof, pub_signals)
    }

    fn verify_with_vk(
        env: Env,
        vk: VerificationKey,
        proof: Proof,
        pub_signals: Vec<Fr>,
    ) -> Result<bool, Groth16Error> {
        let bls = env.crypto().bls12_381();

        if pub_signals.len() + 1 != vk.ic.len() {
            return Err(Groth16Error::MalformedVerifyingKey);
        }

        let mut vk_x = vk.ic.get(0).unwrap();
        for (s, v) in pub_signals.iter().zip(vk.ic.iter().skip(1)) {
            let prod = bls.g1_mul(&v, &s);
            vk_x = bls.g1_add(&vk_x, &prod);
        }

        let neg_a = -proof.a;
        let vp1 = vec![&env, neg_a, vk.alpha, vk_x, proof.c];
        let vp2 = vec![&env, proof.b, vk.beta, vk.gamma, vk.delta];

        Ok(bls.pairing_check(vp1, vp2))
    }
}

mod test;
mod vk;
