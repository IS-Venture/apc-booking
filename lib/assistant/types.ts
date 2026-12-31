/** Shapes shared by the assistant's server code and its chat panel (no I/O, safe in client components). */

export type AssistantMode = "off" | "read_only" | "on";

/** What the chat panel shows for a proposed change. Texts are already in the staff member's language. */
export type ProposalView = {
  title: string;
  lines: { label: string; before: string; after: string }[];
  warnings: string[];
  /** a change of time or artist: the panel offers "Avisar a la clienta" (off by default) */
  canNotify: boolean;
  /** an entry that sends nothing to anyone: several of these can be accepted with one button */
  batch?: boolean;
};

/** A proposal as the panel receives it: the signed token is sent back unchanged to apply it. */
export type ProposalCard = { id: string; token: string; view: ProposalView };

/** One entry of the visible conversation. */
export type ChatItem =
  | { type: "user"; text: string; /** small previews (data: URLs) of the photos sent with it */ photos?: string[] }
  | { type: "assistant"; text: string }
  | { type: "proposal"; card: ProposalCard; state: "pending" | "applied" | "rejected" | "failed"; result?: string }
  | { type: "error"; text: string };
