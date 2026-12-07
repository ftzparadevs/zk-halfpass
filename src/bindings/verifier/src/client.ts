import {Groth16Error, Proof, VerificationKey, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  root(options?: MethodOptions): Promise<AssembledTransaction<bigint | null>>;
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, Groth16Error>>>;
  /**
   * Redeems a half-price entitlement for one event. Returns the nullifier.
   * Cheap state checks run before the pairing so bad calls fail fast.
   */
  claim({ proof, pub_signals }: { proof: Proof; pub_signals: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Groth16Error>>>;
  /**
   * Number of accepted claims for an event.
   */
  claims({ event_id }: { event_id: number }, options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Replaces the contract WASM in place, keeping the contract ID.
   */
  upgrade({ new_wasm_hash }: { new_wasm_hash: Buffer }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Groth16Error>>>;
  version(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  /**
   * Publishes the issuer's credential Merkle root (re-issue = new root).
   */
  set_root({ root }: { root: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Groth16Error>>>;
  is_claimed({ nullifier }: { nullifier: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Registers an event. `cutoff` (YYYYMMDD) = event date minus 60 years:
   * seniors must be born on or before it. Students are eligible regardless.
   */
  create_event({ event_id, cutoff }: { event_id: number; cutoff: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Groth16Error>>>;
  event_cutoff({ event_id }: { event_id: number }, options?: MethodOptions): Promise<AssembledTransaction<number | null>>;
  /**
   * Pure math helper: verifies against a caller-supplied VK. It is NOT an
   * authorization primitive (anyone can craft a VK that accepts anything);
   * `claim` therefore only uses the embedded VK.
   */
  verify_proof({ vk, proof, pub_signals }: { vk: VerificationKey; proof: Proof; pub_signals: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Groth16Error>>>;
  /**
   * Verifies with the VK baked in by `ctg zk build --embed-vk` (src/vk.rs).
   */
  verify_proof_embedded({ proof, pub_signals }: { proof: Proof; pub_signals: Array<bigint> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Groth16Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAQAAAAAAAAAAAAAABVByb29mAAAAAAAAAwAAAAAAAAABYQAAAAAAA+4AAABgAAAAAAAAAAFiAAAAAAAD7gAAAMAAAAAAAAAAAWMAAAAAAAPuAAAAYA==", "AAAABQAAAJZQdWJsaWMgY2xhaW0gbG9nOiBubyBwZXJzb25hbCBkYXRhLCBvbmx5IHRoZSBudWxsaWZpZXIgYW5kIHRoZSBpc3N1ZXIgcm9vdAp0aGUgcHJvb2Ygd2FzIGNoZWNrZWQgYWdhaW5zdC4gSW5kZXhlcnMgcmVidWlsZCB0aGUgY2xhaW0gcmVnaXN0cnkgZnJvbSBpdC4AAAAAAAAAAAAHQ2xhaW1lZAAAAAABAAAAB2NsYWltZWQAAAAAAwAAAAAAAAAIZXZlbnRfaWQAAAAEAAAAAQAAAAAAAAAJbnVsbGlmaWVyAAAAAAAADAAAAAAAAAAAAAAABHJvb3QAAAAMAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAAC1Jvb3RVcGRhdGVkAAAAAAEAAAAMcm9vdF91cGRhdGVkAAAAAQAAAAAAAAAEcm9vdAAAAAwAAAAAAAAAAg==", "AAAABAAAAAAAAAAAAAAADEdyb3RoMTZFcnJvcgAAAAkAAAAAAAAAFU1hbGZvcm1lZFZlcmlmeWluZ0tleQAAAAAAAAAAAAAAAAAAC0FkbWluTm90U2V0AAAAAAEAAAAAAAAAClJvb3ROb3RTZXQAAAAAAAIAAAAAAAAADFVua25vd25FdmVudAAAAAMAAAAAAAAACVdyb25nUm9vdAAAAAAAAAQAAAAAAAAAC1dyb25nQ3V0b2ZmAAAAAAUAAAAAAAAADkFscmVhZHlDbGFpbWVkAAAAAAAGAAAAAAAAAAxJbnZhbGlkUHJvb2YAAAAHAAAAAAAAABBXcm9uZ1NpZ25hbENvdW50AAAACA==", "AAAAAAAAAAAAAAAEcm9vdAAAAAAAAAABAAAD6AAAAAw=", "AAAABQAAAAAAAAAAAAAADEV2ZW50Q3JlYXRlZAAAAAEAAAANZXZlbnRfY3JlYXRlZAAAAAAAAAIAAAAAAAAACGV2ZW50X2lkAAAABAAAAAEAAAAAAAAABmN1dG9mZgAAAAAABAAAAAAAAAAC", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAIhSZWRlZW1zIGEgaGFsZi1wcmljZSBlbnRpdGxlbWVudCBmb3Igb25lIGV2ZW50LiBSZXR1cm5zIHRoZSBudWxsaWZpZXIuCkNoZWFwIHN0YXRlIGNoZWNrcyBydW4gYmVmb3JlIHRoZSBwYWlyaW5nIHNvIGJhZCBjYWxscyBmYWlsIGZhc3QuAAAABWNsYWltAAAAAAAAAgAAAAAAAAAFcHJvb2YAAAAAAAfQAAAABVByb29mAAAAAAAAAAAAAAtwdWJfc2lnbmFscwAAAAPqAAAADAAAAAEAAAPpAAAADAAAB9AAAAAMR3JvdGgxNkVycm9y", "AAAAAAAAACdOdW1iZXIgb2YgYWNjZXB0ZWQgY2xhaW1zIGZvciBhbiBldmVudC4AAAAABmNsYWltcwAAAAAAAQAAAAAAAAAIZXZlbnRfaWQAAAAEAAAAAQAAAAQ=", "AAAAAQAAAAAAAAAAAAAAD1ZlcmlmaWNhdGlvbktleQAAAAAFAAAAAAAAAAVhbHBoYQAAAAAAA+4AAABgAAAAAAAAAARiZXRhAAAD7gAAAMAAAAAAAAAABWRlbHRhAAAAAAAD7gAAAMAAAAAAAAAABWdhbW1hAAAAAAAD7gAAAMAAAAAAAAAAAmljAAAAAAPqAAAD7gAAAGA=", "AAAAAAAAAD1SZXBsYWNlcyB0aGUgY29udHJhY3QgV0FTTSBpbiBwbGFjZSwga2VlcGluZyB0aGUgY29udHJhY3QgSUQuAAAAAAAAB3VwZ3JhZGUAAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAAAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAAAQ=", "AAAAAAAAAERQdWJsaXNoZXMgdGhlIGlzc3VlcidzIGNyZWRlbnRpYWwgTWVya2xlIHJvb3QgKHJlLWlzc3VlID0gbmV3IHJvb3QpLgAAAAhzZXRfcm9vdAAAAAEAAAAAAAAABHJvb3QAAAAMAAAAAQAAA+kAAAACAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAAAAAAAKaXNfY2xhaW1lZAAAAAAAAQAAAAAAAAAJbnVsbGlmaWVyAAAAAAAADAAAAAEAAAAB", "AAAAAAAAAIxSZWdpc3RlcnMgYW4gZXZlbnQuIGBjdXRvZmZgIChZWVlZTU1ERCkgPSBldmVudCBkYXRlIG1pbnVzIDYwIHllYXJzOgpzZW5pb3JzIG11c3QgYmUgYm9ybiBvbiBvciBiZWZvcmUgaXQuIFN0dWRlbnRzIGFyZSBlbGlnaWJsZSByZWdhcmRsZXNzLgAAAAxjcmVhdGVfZXZlbnQAAAACAAAAAAAAAAhldmVudF9pZAAAAAQAAAAAAAAABmN1dG9mZgAAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAAMR3JvdGgxNkVycm9y", "AAAAAAAAAAAAAAAMZXZlbnRfY3V0b2ZmAAAAAQAAAAAAAAAIZXZlbnRfaWQAAAAEAAAAAQAAA+gAAAAE", "AAAAAAAAALlQdXJlIG1hdGggaGVscGVyOiB2ZXJpZmllcyBhZ2FpbnN0IGEgY2FsbGVyLXN1cHBsaWVkIFZLLiBJdCBpcyBOT1QgYW4KYXV0aG9yaXphdGlvbiBwcmltaXRpdmUgKGFueW9uZSBjYW4gY3JhZnQgYSBWSyB0aGF0IGFjY2VwdHMgYW55dGhpbmcpOwpgY2xhaW1gIHRoZXJlZm9yZSBvbmx5IHVzZXMgdGhlIGVtYmVkZGVkIFZLLgAAAAAAAAx2ZXJpZnlfcHJvb2YAAAADAAAAAAAAAAJ2awAAAAAH0AAAAA9WZXJpZmljYXRpb25LZXkAAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAFUHJvb2YAAAAAAAAAAAAAC3B1Yl9zaWduYWxzAAAAA+oAAAAMAAAAAQAAA+kAAAABAAAH0AAAAAxHcm90aDE2RXJyb3I=", "AAAAAAAAAJ5TdG9yZXMgdGhlIGFjY291bnQgYWxsb3dlZCB0byBjYWxsIGB1cGdyYWRlYCBhbmQgbWFuYWdlIHJvb3RzL2V2ZW50cy4KQ2FhdGluZ2EgcGFzc2VzIHRoZSBkZXBsb3lpbmcgaWRlbnRpdHkgdmlhIGBkZXBsb3lBcmdzOiB7IGFkbWluOiAiJHtzb3VyY2UuYWRkcmVzc30iIH1gLgAAAAAADV9fY29uc3RydWN0b3IAAAAAAAABAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAA", "AAAAAAAAAEdWZXJpZmllcyB3aXRoIHRoZSBWSyBiYWtlZCBpbiBieSBgY3RnIHprIGJ1aWxkIC0tZW1iZWQtdmtgIChzcmMvdmsucnMpLgAAAAAVdmVyaWZ5X3Byb29mX2VtYmVkZGVkAAAAAAAAAgAAAAAAAAAFcHJvb2YAAAAAAAfQAAAABVByb29mAAAAAAAAAAAAAAtwdWJfc2lnbmFscwAAAAPqAAAADAAAAAEAAAPpAAAAAQAAB9AAAAAMR3JvdGgxNkVycm9y"]),
      options
    );
  }

   static deploy<T = Client>({ admin }: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Buffer | Uint8Array; address?: string; } & ({ wasmHash: Buffer | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({ admin }, options);
  }
  public readonly fromJSON = {
    root : this.txFromJSON<bigint | null>,  admin : this.txFromJSON<Result<string, Groth16Error>>,  claim : this.txFromJSON<Result<bigint, Groth16Error>>,  claims : this.txFromJSON<number>,  upgrade : this.txFromJSON<Result<null, Groth16Error>>,  version : this.txFromJSON<number>,  set_root : this.txFromJSON<Result<null, Groth16Error>>,  is_claimed : this.txFromJSON<boolean>,  create_event : this.txFromJSON<Result<null, Groth16Error>>,  event_cutoff : this.txFromJSON<number | null>,  verify_proof : this.txFromJSON<Result<boolean, Groth16Error>>,  verify_proof_embedded : this.txFromJSON<Result<boolean, Groth16Error>>
  };

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "Claimed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  claimedEventFilter(topicValues?: { event_id?: number }): string[] {
    return this.spec.eventTopicFilter("Claimed", topicValues);
  }
  /**
   * Build a topics filter row for the "RootUpdated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  rootUpdatedEventFilter(): string[] {
    return this.spec.eventTopicFilter("RootUpdated");
  }
  /**
   * Build a topics filter row for the "EventCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  eventCreatedEventFilter(topicValues?: { event_id?: number }): string[] {
    return this.spec.eventTopicFilter("EventCreated", topicValues);
  }
}