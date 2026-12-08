#![cfg(test)]
extern crate std;

use ark_bls12_381::{Fq, Fq2};
use ark_serialize::CanonicalSerialize;
use core::str::FromStr;
use soroban_sdk::{
    crypto::bls12_381::{
        Bls12381Fr as Fr, Bls12381G1Affine as G1Affine, Bls12381G2Affine as G2Affine,
        G1_SERIALIZED_SIZE, G2_SERIALIZED_SIZE,
    },
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    Address, Bytes, Env, IntoVal, Symbol, Vec, U256,
};

use crate::{
    DataKey, Groth16Error, Groth16Verifier, Groth16VerifierClient, Proof, VerificationKey,
};

fn g1_from_coords(env: &Env, x: &str, y: &str) -> G1Affine {
    let ark_g1 = ark_bls12_381::G1Affine::new(Fq::from_str(x).unwrap(), Fq::from_str(y).unwrap());
    let mut buf = [0u8; G1_SERIALIZED_SIZE];
    ark_g1.serialize_uncompressed(&mut buf[..]).unwrap();
    G1Affine::from_array(env, &buf)
}

fn g2_from_coords(env: &Env, x1: &str, x2: &str, y1: &str, y2: &str) -> G2Affine {
    let x = Fq2::new(Fq::from_str(x1).unwrap(), Fq::from_str(x2).unwrap());
    let y = Fq2::new(Fq::from_str(y1).unwrap(), Fq::from_str(y2).unwrap());
    let ark_g2 = ark_bls12_381::G2Affine::new(x, y);
    let mut buf = [0u8; G2_SERIALIZED_SIZE];
    ark_g2.serialize_uncompressed(&mut buf[..]).unwrap();
    G2Affine::from_array(env, &buf)
}

fn create_client(e: &Env) -> Groth16VerifierClient<'_> {
    let admin = Address::generate(e);
    Groth16VerifierClient::new(e, &e.register(Groth16Verifier {}, (admin,)))
}

// Smallest WASM module the host accepts as a contract: only the
// `contractenvmetav0` custom section declaring interface version 22.0.
const MINIMAL_CONTRACT_WASM: [u8; 40] = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // magic + version
    0x00, 0x1e, // custom section, 30 bytes
    0x11, b'c', b'o', b'n', b't', b'r', b'a', b'c', b't', b'e', b'n', b'v', b'm', b'e', b't', b'a',
    b'v', b'0', // name
    0x00, 0x00, 0x00, 0x00, // SC_ENV_META_KIND_INTERFACE_VERSION
    0x00, 0x00, 0x00, 0x16, // protocol 22
    0x00, 0x00, 0x00, 0x00, // pre-release 0
];

#[test]
fn constructor_stores_admin() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let client =
        Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin.clone(),)));

    assert_eq!(client.admin(), admin);
}

#[test]
fn upgrade_requires_admin_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let contract_id = env.register(Groth16Verifier {}, (admin.clone(),));
    let client = Groth16VerifierClient::new(&env, &contract_id);
    let new_wasm_hash = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));

    env.mock_all_auths();
    client.upgrade(&new_wasm_hash);

    assert_eq!(
        env.auths(),
        std::vec![(
            admin,
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    contract_id,
                    Symbol::new(&env, "upgrade"),
                    (new_wasm_hash,).into_val(&env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn upgrade_rejects_non_admin() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let attacker = Address::generate(&env);
    let contract_id = env.register(Groth16Verifier {}, (admin,));
    let client = Groth16VerifierClient::new(&env, &contract_id);
    let new_wasm_hash = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));

    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            fn_name: "upgrade",
            args: (new_wasm_hash.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_upgrade(&new_wasm_hash).is_err());
}

#[test]
fn upgrade_rejects_unsigned_call() {
    let env = Env::default();
    let client = create_client(&env);
    let new_wasm_hash = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));

    assert!(client.try_upgrade(&new_wasm_hash).is_err());
}

#[test]
fn admin_and_upgrade_return_admin_not_set_without_an_admin() {
    let env = Env::default();
    let contract_id = env.register(Groth16Verifier {}, (Address::generate(&env),));
    let client = Groth16VerifierClient::new(&env, &contract_id);
    env.as_contract(&contract_id, || {
        env.storage().instance().remove(&DataKey::Admin)
    });
    let new_wasm_hash = env
        .deployer()
        .upload_contract_wasm(Bytes::from_array(&env, &MINIMAL_CONTRACT_WASM));

    env.mock_all_auths();
    assert_eq!(client.try_admin(), Err(Ok(Groth16Error::AdminNotSet)));
    assert_eq!(
        client.try_upgrade(&new_wasm_hash),
        Err(Ok(Groth16Error::AdminNotSet))
    );
}

#[test]
fn test() {
    let env = Env::default();

    let alphax = "851850525556173310373115880154698084608631105506432893865500290442025919078535925294035153152030470398262539759609";
    let alphay = "2637289349983507610125993281171282870664683328789064436670091381805667870657250691837988574635646688089951719927247";

    let betax1 = "1312620381151154625549413690218290437739613987001512553647554932245743783919690104921577716179019375920325686841943";
    let betax2 = "1853421227732662200477195678252233549930451033531229987959164216695698667330234953033341200627605777603511819497457";
    let betay1 = "3215807833988244618006117550809420301978856703407297742347804415291049013404133666905173282837707341742014140541018";
    let betay2 = "812366606879346135498483310623227330050424196838294715759414425317592599094348477520229174120664109186562798527696";

    let gammax1 = "352701069587466618187139116011060144890029952792775240219908644239793785735715026873347600343865175952761926303160";
    let gammax2 = "3059144344244213709971259814753781636986470325476647558659373206291635324768958432433509563104347017837885763365758";
    let gammay1 = "1985150602287291935568054521177171638300868978215655730859378665066344726373823718423869104263333984641494340347905";
    let gammay2 = "927553665492332455747201965776037880757740193453592970025027978793976877002675564980949289727957565575433344219582";

    let deltax1 = "2981843938988033214458466658185878126396080429969635248100956025957789319926032198626745120548947333202362392267114";
    let deltax2 = "2236695112259305382987038341098587500598216646308901956168137697892380899086228863246537938263638056666003066263342";
    let deltay1 = "717163810166643254871951856655865822196000925757284470845197358532703820821048809982340614428800986999944933231635";
    let deltay2 = "3496058064578305387608803828034117220735807855182872031001942587835768203820179263722136810383631418598310938506798";

    let ic0x = "829685638389803071404995253486571779300247099942205634643821309129201420207693030476756893332812706176564514055395";
    let ic0y = "3455508165409829148751617737772894557887792278044850553785496869183933597103951941805834639972489587640583544390358";

    let ic1x = "2645559270376031734407122278942646687260452979296081924477586893972449945444985371392950465676350735694002713633589";
    let ic1y = "2241039659097418315097403108596818813895651201896886552939297756980670248638746432560267634304593609165964274111037";

    let vk = VerificationKey {
        alpha: g1_from_coords(&env, alphax, alphay),
        beta: g2_from_coords(&env, betax1, betax2, betay1, betay2),
        gamma: g2_from_coords(&env, gammax1, gammax2, gammay1, gammay2),
        delta: g2_from_coords(&env, deltax1, deltax2, deltay1, deltay2),
        ic: Vec::from_array(
            &env,
            [
                g1_from_coords(&env, ic0x, ic0y),
                g1_from_coords(&env, ic1x, ic1y),
            ],
        ),
    };

    let pi_ax = "314442236668110257304682488877371582255161413673331360366570443799415414639292047869143313601702131653514009114222";
    let pi_ay = "2384632327855835824635705027009217874826122107057894594162233214798350178691568018290025994699762298534539543934607";
    let pi_bx1 = "428844167033934720609657613212495751617651348480870890908850335525890280786532876634895457032623422366474694342656";
    let pi_bx2 = "3083139526360252775789959298805261067575555607578161553873977966165446991459924053189383038704105379290158793353905";
    let pi_by1 = "1590919422794657666432683000821892403620510405626533455397042191265963587891653562867091397248216891852168698286910";
    let pi_by2 = "3617931039814164588401589536353142503544155307022467123698224064329647390280346725086550997337076315487486714327146";
    let pi_cx = "3052934797502613468327963344215392478880720823583493172692775426011388142569325036386650708808320216973179639719187";
    let pi_cy = "2028185281516938724429867827057869371578022471499780916652824405212207527699373814371051328341613972789943854539597";

    let proof = Proof {
        a: g1_from_coords(&env, pi_ax, pi_ay),
        b: g2_from_coords(&env, pi_bx1, pi_bx2, pi_by1, pi_by2),
        c: g1_from_coords(&env, pi_cx, pi_cy),
    };

    let client = create_client(&env);

    let output = Vec::from_array(&env, [Fr::from_u256(U256::from_u32(&env, 33))]);
    let res = client.verify_proof(&vk, &proof, &output);
    assert_eq!(res, true);

    let bad_output = Vec::from_array(&env, [Fr::from_u256(U256::from_u32(&env, 22))]);
    let res = client.verify_proof(&vk, &proof, &bad_output);
    assert_eq!(res, false);
}

// ---------------------------------------------------------------------------
// HalfPass claim tests. Fixtures are real snarkjs outputs for the circuit
// in circuits/main.circom, proven against the VK embedded in src/vk.rs
// (regenerate with scripts/make-fixtures.sh after any circuit/ceremony change).
// ---------------------------------------------------------------------------
mod claim {
    use super::*;
    use crate::{Claimed, EventCreated, RootUpdated};
    use ark_ff::{BigInteger, PrimeField};
    use soroban_sdk::{testutils::Events as _, BytesN, Event};

    const ANA_PROOF: &str = include_str!("../fixtures/ana_proof.json");
    const ANA_PUBLIC: &str = include_str!("../fixtures/ana_public.json");
    const JOAO_PROOF: &str = include_str!("../fixtures/joao_proof.json");
    const JOAO_PUBLIC: &str = include_str!("../fixtures/joao_public.json");
    const EVENT_ID: u32 = 1;
    const CUTOFF: u32 = 19661210;

    fn fr(env: &Env, dec: &str) -> Fr {
        let v = ark_bls12_381::Fr::from_str(dec).unwrap().into_bigint().to_bytes_be();
        Fr::from_bytes(BytesN::from_array(env, &v.try_into().unwrap()))
    }

    fn proof(env: &Env, json: &str) -> Proof {
        let j: serde_json::Value = serde_json::from_str(json).unwrap();
        let s = |v: &serde_json::Value| std::string::String::from(v.as_str().unwrap());
        Proof {
            a: g1_from_coords(env, &s(&j["pi_a"][0]), &s(&j["pi_a"][1])),
            b: g2_from_coords(
                env,
                &s(&j["pi_b"][0][0]),
                &s(&j["pi_b"][0][1]),
                &s(&j["pi_b"][1][0]),
                &s(&j["pi_b"][1][1]),
            ),
            c: g1_from_coords(env, &s(&j["pi_c"][0]), &s(&j["pi_c"][1])),
        }
    }

    fn signals(env: &Env, json: &str) -> Vec<Fr> {
        let j: std::vec::Vec<std::string::String> = serde_json::from_str(json).unwrap();
        let mut v = Vec::new(env);
        for s in j {
            v.push_back(fr(env, &s));
        }
        v
    }

    fn setup(env: &Env) -> Groth16VerifierClient<'_> {
        let admin = Address::generate(env);
        let client = Groth16VerifierClient::new(env, &env.register(Groth16Verifier {}, (admin,)));
        env.mock_all_auths();
        let root = signals(env, ANA_PUBLIC).get(1).unwrap().to_u256();
        client.set_root(&root);
        client.create_event(&EVENT_ID, &CUTOFF);
        client
    }

    #[test]
    fn student_claim_accepted_and_nullifier_burned() {
        let env = Env::default();
        let c = setup(&env);
        let pubs = signals(&env, ANA_PUBLIC);
        let n = c.claim(&proof(&env, ANA_PROOF), &pubs);
        assert_eq!(n, pubs.get(0).unwrap().to_u256());
        // events() covers the last invocation only, so check before is_claimed.
        let root = pubs.get(1).unwrap().to_u256();
        let want = Claimed { event_id: EVENT_ID, nullifier: n.clone(), root }.to_xdr(&env, &c.address);
        assert!(env.events().all().filter_by_contract(&c.address).events().contains(&want));
        assert!(c.is_claimed(&n));
    }

    #[test]
    fn senior_claim_accepted() {
        let env = Env::default();
        let c = setup(&env);
        c.claim(&proof(&env, JOAO_PROOF), &signals(&env, JOAO_PUBLIC));
    }

    #[test]
    fn replay_rejected() {
        let env = Env::default();
        let c = setup(&env);
        let (p, s) = (proof(&env, ANA_PROOF), signals(&env, ANA_PUBLIC));
        c.claim(&p, &s);
        assert_eq!(c.try_claim(&p, &s), Err(Ok(Groth16Error::AlreadyClaimed)));
    }

    #[test]
    fn non_canonical_nullifier_is_still_a_replay() {
        // nullifier + r is the same field element; the SDK reduces Fr, so it
        // must hit the same storage key instead of minting a second ticket.
        let env = Env::default();
        let c = setup(&env);
        let (p, mut s) = (proof(&env, ANA_PROOF), signals(&env, ANA_PUBLIC));
        c.claim(&p, &s);
        let r = U256::from_be_bytes(
            &env,
            &Bytes::from_slice(&env, &ark_bls12_381::Fr::MODULUS.to_bytes_be()),
        );
        let shifted = s.get(0).unwrap().to_u256().add(&r);
        s.set(0, Fr::from_u256(shifted));
        assert_eq!(c.try_claim(&p, &s), Err(Ok(Groth16Error::AlreadyClaimed)));
    }

    #[test]
    fn invalid_proof_rejected_forged_nullifier() {
        let env = Env::default();
        let c = setup(&env);
        let mut s = signals(&env, ANA_PUBLIC);
        let forged = env.crypto().bls12_381().fr_add(&s.get(0).unwrap(), &fr(&env, "1"));
        s.set(0, forged);
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &s),
            Err(Ok(Groth16Error::InvalidProof))
        );
    }

    #[test]
    fn invalid_proof_rejected_swapped_proof() {
        // Ana's proof cannot authorize João's public signals.
        let env = Env::default();
        let c = setup(&env);
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, JOAO_PUBLIC)),
            Err(Ok(Groth16Error::InvalidProof))
        );
        assert!(!c.is_claimed(&signals(&env, JOAO_PUBLIC).get(0).unwrap().to_u256()));
    }

    #[test]
    fn rotated_root_rejects_old_proofs() {
        let env = Env::default();
        let c = setup(&env);
        c.set_root(&U256::from_u32(&env, 42));
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC)),
            Err(Ok(Groth16Error::WrongRoot))
        );
    }

    #[test]
    fn cutoff_is_pinned_by_the_contract() {
        // A prover cannot pick a lenient cutoff (e.g. "born before 2030").
        let env = Env::default();
        let c = setup(&env);
        c.create_event(&EVENT_ID, &19661211);
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC)),
            Err(Ok(Groth16Error::WrongCutoff))
        );
    }

    #[test]
    fn unknown_event_rejected() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let c = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin,)));
        env.mock_all_auths();
        c.set_root(&signals(&env, ANA_PUBLIC).get(1).unwrap().to_u256());
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC)),
            Err(Ok(Groth16Error::UnknownEvent))
        );
    }

    #[test]
    fn wrong_signal_count_rejected() {
        let env = Env::default();
        let c = setup(&env);
        let mut s = signals(&env, ANA_PUBLIC);
        s.pop_back();
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &s),
            Err(Ok(Groth16Error::WrongSignalCount))
        );
    }

    #[test]
    fn admin_ops_require_admin_auth() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let c = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin,)));
        assert!(c.try_set_root(&U256::from_u32(&env, 1)).is_err());
        assert!(c.try_create_event(&1, &1).is_err());
    }

    #[test]
    fn claims_are_counted_per_event_and_failures_do_not_count() {
        let env = Env::default();
        let c = setup(&env);
        assert_eq!(c.claims(&EVENT_ID), 0);
        c.claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC));
        let _ = c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC)); // replay
        let _ = c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, JOAO_PUBLIC)); // invalid
        assert_eq!(c.claims(&EVENT_ID), 1);
        c.claim(&proof(&env, JOAO_PROOF), &signals(&env, JOAO_PUBLIC));
        assert_eq!(c.claims(&EVENT_ID), 2);
        assert_eq!(c.claims(&99), 0);
    }

    #[test]
    fn rejected_claim_leaves_no_state() {
        let env = Env::default();
        let c = setup(&env);
        let mut s = signals(&env, ANA_PUBLIC);
        let forged = env.crypto().bls12_381().fr_add(&s.get(0).unwrap(), &fr(&env, "1"));
        s.set(0, forged.clone());
        assert!(c.try_claim(&proof(&env, ANA_PROOF), &s).is_err());
        assert!(!c.is_claimed(&forged.to_u256()));
        // The genuine proof still works afterwards.
        c.claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC));
    }

    #[test]
    fn same_holder_different_event_has_a_different_nullifier_slot() {
        // The contract keys spent nullifiers globally; the circuit derives them
        // per event. Registering event 2 does not touch event 1's nullifiers.
        let env = Env::default();
        let c = setup(&env);
        c.claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC));
        c.create_event(&2, &CUTOFF);
        assert_eq!(c.claims(&2), 0);
        assert_eq!(c.event_cutoff(&2), Some(CUTOFF));
        assert_eq!(c.event_cutoff(&3), None);
    }

    #[test]
    fn admin_operations_emit_events() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let c = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin,)));
        env.mock_all_auths();
        let root = U256::from_u32(&env, 7);
        c.set_root(&root);
        let want = RootUpdated { root: root.clone() }.to_xdr(&env, &c.address);
        assert!(env.events().all().filter_by_contract(&c.address).events().contains(&want));
        assert_eq!(c.root(), Some(root));
        c.create_event(&5, &19661210);
        let want = EventCreated { event_id: 5, cutoff: 19661210 }.to_xdr(&env, &c.address);
        assert!(env.events().all().filter_by_contract(&c.address).events().contains(&want));
    }

    #[test]
    fn version_is_exposed_for_upgrade_checks() {
        let env = Env::default();
        let c = setup(&env);
        assert_eq!(c.version(), 3);
    }

    #[test]
    fn claim_fits_comfortably_in_the_transaction_budget() {
        let env = Env::default();
        let c = setup(&env);
        env.cost_estimate().budget().reset_default();
        c.claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC));
        let cpu = env.cost_estimate().budget().cpu_instruction_cost();
        let mem = env.cost_estimate().budget().memory_bytes_cost();
        std::println!("claim cost: {cpu} cpu insns, {mem} bytes");
        // Soroban per-transaction limits: 100M+ CPU instructions, 40 MiB memory.
        assert!(cpu < 100_000_000, "cpu {cpu}");
        assert!(mem < 40 * 1024 * 1024, "mem {mem}");
    }

    #[test]
    fn each_public_signal_is_checked_by_the_right_layer() {
        // +1 on each signal: the contract's own checks catch root/event/cutoff
        // before the pairing; the nullifier is only caught by the proof.
        let env = Env::default();
        let c = setup(&env);
        let p = proof(&env, ANA_PROOF);
        let want = [
            Groth16Error::InvalidProof,
            Groth16Error::WrongRoot,
            Groth16Error::UnknownEvent,
            Groth16Error::WrongCutoff,
        ];
        for (i, err) in want.iter().enumerate() {
            let mut s = signals(&env, ANA_PUBLIC);
            let bumped = env.crypto().bls12_381().fr_add(&s.get(i as u32).unwrap(), &fr(&env, "1"));
            s.set(i as u32, bumped);
            assert_eq!(c.try_claim(&p, &s), Err(Ok(*err)), "signal {i}");
        }
        assert_eq!(c.claims(&EVENT_ID), 0);
    }

    #[test]
    fn pairing_binds_root_and_cutoff_even_if_the_admin_registers_them() {
        // A malicious or mistaken admin who registers the forged values still
        // cannot make the old proof verify: the proof binds every signal.
        let env = Env::default();
        let c = setup(&env);
        let p = proof(&env, ANA_PROOF);
        let mut s = signals(&env, ANA_PUBLIC);
        let new_root = env.crypto().bls12_381().fr_add(&s.get(1).unwrap(), &fr(&env, "1"));
        c.set_root(&new_root.to_u256());
        s.set(1, new_root);
        assert_eq!(c.try_claim(&p, &s), Err(Ok(Groth16Error::InvalidProof)));

        let mut s = signals(&env, ANA_PUBLIC);
        c.set_root(&s.get(1).unwrap().to_u256());
        c.create_event(&EVENT_ID, &(CUTOFF + 1));
        s.set(3, fr(&env, "19661211"));
        assert_eq!(c.try_claim(&p, &s), Err(Ok(Groth16Error::InvalidProof)));
    }

    #[test]
    fn mixing_points_from_two_valid_proofs_is_rejected() {
        let env = Env::default();
        let c = setup(&env);
        let (ana, joao) = (proof(&env, ANA_PROOF), proof(&env, JOAO_PROOF));
        let s = signals(&env, ANA_PUBLIC);
        let mixes = [
            Proof { a: joao.a.clone(), b: ana.b.clone(), c: ana.c.clone() },
            Proof { a: ana.a.clone(), b: joao.b.clone(), c: ana.c.clone() },
            Proof { a: ana.a.clone(), b: ana.b.clone(), c: joao.c.clone() },
            Proof { a: ana.c.clone(), b: ana.b.clone(), c: ana.a.clone() },
        ];
        for (i, m) in mixes.iter().enumerate() {
            assert_eq!(c.try_claim(m, &s), Err(Ok(Groth16Error::InvalidProof)), "mix {i}");
        }
        // The genuine proof still works afterwards: failures wrote nothing.
        c.claim(&ana, &s);
    }

    #[test]
    fn nullifier_survives_root_rotation() {
        // Re-issuing credentials (new root) must not re-open spent nullifiers.
        let env = Env::default();
        let c = setup(&env);
        let (p, s) = (proof(&env, ANA_PROOF), signals(&env, ANA_PUBLIC));
        c.claim(&p, &s);
        let root = s.get(1).unwrap().to_u256();
        c.set_root(&U256::from_u32(&env, 7));
        c.set_root(&root);
        assert_eq!(c.try_claim(&p, &s), Err(Ok(Groth16Error::AlreadyClaimed)));
        assert_eq!(c.claims(&EVENT_ID), 1);
    }

    #[test]
    fn spent_nullifier_ttl_is_extended() {
        use soroban_sdk::testutils::storage::Persistent as _;
        let env = Env::default();
        let c = setup(&env);
        let n = c.claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC));
        let ttl = env.as_contract(&c.address, || {
            env.storage().persistent().get_ttl(&crate::DataKey::Nullifier(n.clone()))
        });
        // get_ttl counts the current ledger, so a fresh extension reads NULLIFIER_TTL - 1 (~1 year).
        assert!(ttl >= crate::NULLIFIER_TTL - 1, "ttl {ttl}");
    }

    #[test]
    fn event_ids_cover_the_full_u32_range() {
        let env = Env::default();
        let c = setup(&env);
        for id in [0u32, 1, u32::MAX] {
            assert_eq!(c.event_cutoff(&id), if id == EVENT_ID { Some(CUTOFF) } else { None });
            c.create_event(&id, &19700101);
            assert_eq!(c.event_cutoff(&id), Some(19700101));
            assert_eq!(c.claims(&id), 0);
        }
    }

    #[test]
    fn reads_are_free_of_auth_and_default_sensibly() {
        let env = Env::default();
        let c = create_client(&env);
        assert_eq!(c.root(), None);
        assert_eq!(c.event_cutoff(&1), None);
        assert_eq!(c.claims(&1), 0);
        assert!(!c.is_claimed(&U256::from_u32(&env, 1)));
        assert!(env.auths().is_empty());
    }

    #[test]
    fn claim_without_root_is_rejected() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let c = Groth16VerifierClient::new(&env, &env.register(Groth16Verifier {}, (admin,)));
        assert_eq!(
            c.try_claim(&proof(&env, ANA_PROOF), &signals(&env, ANA_PUBLIC)),
            Err(Ok(Groth16Error::RootNotSet))
        );
    }
}
