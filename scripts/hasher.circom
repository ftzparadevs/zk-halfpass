pragma circom 2.1.6;
// Helper circuit: exposes the exact Poseidon used by main.circom (circomlib
// constants, BLS12-381 scalar field) so off-chain code hashes identically.
include "../circuits/lib/poseidon.circom";

template Hashers() {
    signal input s[1];
    signal input a[2];
    signal input b[3];
    signal output h1;
    signal output h2;
    signal output h3;
    component p1 = Poseidon(1);
    component p2 = Poseidon(2);
    component p3 = Poseidon(3);
    p1.inputs <== s;
    p2.inputs <== a;
    p3.inputs <== b;
    h1 <== p1.out;
    h2 <== p2.out;
    h3 <== p3.out;
}

component main = Hashers();
