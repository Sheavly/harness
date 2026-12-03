/** The bounds of the reader stage (`BodyReaders`); each defaults to its constant. */
export type BodyReaderLimits = {
  /** Bodies read at once, host-wide. */
  reads?: number;
  /** Uploads one conversation holds at once, reading or waiting. */
  perConversation?: number;
  /** Uploads the host holds at once, reading or waiting. */
  inFlight?: number;
};

/** A body that was read: its bytes, and the call that gives back the reader slot it still holds. */
export type BodyRead = { bytes: Uint8Array; freeReader: () => void };

/** An upload the reader stage has taken up. */
export type UploadTicket = {
  /**
   * Reads the upload's body once it is its conversation's turn to read and the host has a free
   * reader: `read` is called then and nowhere else. Rejects with the signal's reason when it aborts
   * in the line, and with what `read` rejects with; either way no slot stays held.
   */
  readBody: (params: { signal: AbortSignal; read: () => Promise<Uint8Array> }) => Promise<BodyRead>;
  /** Ends the upload's count, however it ended; calling it twice ends it once. */
  end: () => void;
};
