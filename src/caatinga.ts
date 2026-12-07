// Direct, wallet-less contract reads through Caatinga's client. The contract
// ID comes from caatinga.artifacts.json (written by `ctg deploy` / `ctg upgrade`).
import { createCaatingaClient } from "@caatinga/client";
import type { CaatingaArtifacts } from "@caatinga/core/browser";
import artifactsJson from "../caatinga.artifacts.json";
import * as Verifier from "./bindings/verifier";
import { appNetwork } from "./network.js";

export const artifacts = artifactsJson as CaatingaArtifacts;

export const caatingaClient = createCaatingaClient({
  network: appNetwork,
  artifacts,
  contracts: { verifier: { binding: Verifier } },
});

/** Has this nullifier already been spent? Read straight from the contract. */
export async function isClaimedOnChain(nullifier: string): Promise<boolean> {
  return caatingaClient.contract("verifier").read<boolean>("is_claimed", { nullifier: BigInt(nullifier) });
}
