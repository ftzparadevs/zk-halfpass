import { Buffer } from 'buffer';

    /**
 * Struct: Proof
 */
export interface Proof {
  a: Buffer;
  b: Buffer;
  c: Buffer;
}

/**
 * Public claim log: no personal data, only the nullifier and the issuer root
 * the proof was checked against. Indexers rebuild the claim registry from it.
 */
export interface ClaimedEvent {
  name: "Claimed";
  data: {
    event_id: number;
    nullifier?: bigint;
    root?: bigint;
  };
}

/**
 * Event: RootUpdated
 */
export interface RootUpdatedEvent {
  name: "RootUpdated";
  data: {
    root?: bigint;
  };
}

/**
 * Error Enum: Groth16Error
 */
export const Groth16Error = {
  0 : { message: "MalformedVerifyingKey" },
  1 : { message: "AdminNotSet" },
  2 : { message: "RootNotSet" },
  3 : { message: "UnknownEvent" },
  4 : { message: "WrongRoot" },
  5 : { message: "WrongCutoff" },
  6 : { message: "AlreadyClaimed" },
  7 : { message: "InvalidProof" },
  8 : { message: "WrongSignalCount" }
}

export interface Groth16Error {
  message: string;
}

/**
 * Event: EventCreated
 */
export interface EventCreatedEvent {
  name: "EventCreated";
  data: {
    event_id: number;
    cutoff?: number;
  };
}

/**
 * Struct: VerificationKey
 */
export interface VerificationKey {
  alpha: Buffer;
  beta: Buffer;
  delta: Buffer;
  gamma: Buffer;
  ic: Array<Buffer>;
}
    export type ContractEvent = ClaimedEvent | RootUpdatedEvent | EventCreatedEvent;
    