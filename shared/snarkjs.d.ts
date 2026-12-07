// Minimal types for the parts of snarkjs 0.7 that HalfPass uses.
declare module "snarkjs" {
  type Signals = Record<string, string | string[]>;
  export const groth16: {
    fullProve(input: Signals, wasm: string | Uint8Array, zkey: string | Uint8Array): Promise<{ proof: any; publicSignals: string[] }>;
    verify(vk: object, publicSignals: string[], proof: object): Promise<boolean>;
  };
  export const curves: { getCurveFromName(name: string): Promise<{ terminate(): Promise<void> }> };
}
