pragma circom 2.1.6;

// HalfPass: prove you are entitled to a half-price ticket (Brazil's
// "meia-entrada": students by Law 12.933/2013, people aged 60+ by the Elderly
// Statute) without revealing who you are, your birth date or your category.
//
// Credential: the holder picks a random `secret` and hands the issuer only
// idCommitment = Poseidon(secret). The issuer (student union, city hall...)
// checks documents and adds leaf = Poseidon(idCommitment, birthDate, category)
// to a Merkle tree whose root is published on-chain. The issuer never learns
// `secret`, so it cannot compute nullifiers and link claims to people.
//
// Public signals (snarkjs order: outputs first, then public inputs):
//   [0] nullifier = Poseidon(secret, eventId)  -> one claim per credential per event
//   [1] root      -> must equal the issuer root stored in the contract
//   [2] eventId   -> must be an event registered in the contract
//   [3] cutoff    -> YYYYMMDD; 60+ means birthDate <= cutoff (contract pins it per event)

include "lib/poseidon.circom";
include "lib/comparators.circom";
include "lib/bitify.circom";

template MerkleRoot(DEPTH) {
    signal input leaf;
    signal input pathElements[DEPTH];
    signal input pathIndices[DEPTH];
    signal output root;

    signal cur[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];
    component h[DEPTH];
    cur[0] <== leaf;
    for (var i = 0; i < DEPTH; i++) {
        pathIndices[i] * (pathIndices[i] - 1) === 0; // boolean
        // index 0: cur is the left child; index 1: cur is the right child
        left[i] <== cur[i] + pathIndices[i] * (pathElements[i] - cur[i]);
        right[i] <== pathElements[i] + pathIndices[i] * (cur[i] - pathElements[i]);
        h[i] = Poseidon(2);
        h[i].inputs[0] <== left[i];
        h[i].inputs[1] <== right[i];
        cur[i + 1] <== h[i].out;
    }
    root <== cur[DEPTH];
}

template HalfPass(DEPTH) {
    // public
    signal input root;
    signal input eventId;
    signal input cutoff;
    // private
    signal input secret;
    signal input birthDate;   // YYYYMMDD
    signal input category;    // 0 = general public, 1 = student
    signal input pathElements[DEPTH];
    signal input pathIndices[DEPTH];

    signal output nullifier;

    // Range checks so the 32-bit comparator below is sound.
    component bdBits = Num2Bits(32);
    bdBits.in <== birthDate;
    component coBits = Num2Bits(32);
    coBits.in <== cutoff;
    category * (category - 1) === 0;

    // 1. The credential is in the issuer's tree.
    component idc = Poseidon(1);
    idc.inputs[0] <== secret;
    component leaf = Poseidon(3);
    leaf.inputs[0] <== idc.out;
    leaf.inputs[1] <== birthDate;
    leaf.inputs[2] <== category;
    component tree = MerkleRoot(DEPTH);
    tree.leaf <== leaf.out;
    for (var i = 0; i < DEPTH; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    tree.root === root;

    // 2. Eligible: student OR born on/before the cutoff (60+ on event day).
    component senior = LessEqThan(32);
    senior.in[0] <== birthDate;
    senior.in[1] <== cutoff;
    (1 - category) * (1 - senior.out) === 0;

    // 3. Per-event nullifier: unlinkable across events, unique within one.
    component nul = Poseidon(2);
    nul.inputs[0] <== secret;
    nul.inputs[1] <== eventId;
    nullifier <== nul.out;
}

component main {public [root, eventId, cutoff]} = HalfPass(8);
