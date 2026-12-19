export type ProvisionNodeType =
  | "part"
  | "chapter"
  | "crossHeading"
  | "section"
  | "subsection"
  | "intro"
  | "paragraph"
  | "subparagraph"
  | "wrapUp"
  | "noteAuthorial"
  | "text"
  | "attachment"
  | "entryIntoForce"
  | "conclusions"
  | "hcontainer";

export type ChangeType = "ADDED" | "MODIFIED" | "REPEALED" | "RENUMBERED";

export interface DiffOp {
  op: "eq" | "ins" | "del";
  text: string;
}

export interface ProvisionRef {
  text: string;
  href: string;
}

export type ContentBlock =
  | {
      type: "p";
      text: string;
      refs: ProvisionRef[];
    }
  | {
      type: "table";
      rows: string[][];
    }
  | {
      type: "image";
      src: string;
      alt?: string;
      width?: string;
      height?: string;
    }
  | {
      type: "latex";
      tex: string;
    }
  | {
      type: "link";
      text: string;
      href: string;
    };

export interface ActBundle {
  workId: string; // e.g. "2018/729" or "1889/39-001"
  docNumber: string; // e.g. "729/2018"
  eliUri: string;
  title: string;
  isInForce: boolean;
  metadata: {
    dateIssued?: string;
    entryIntoForce?: string;
    administrativeBranch?: string;
    typeStatute?: string;
    keywords: string[];
    repeals: string[];
    repealedBy: string[];
    issuedUnderThisAct: string[];
    pendingProposals: { label: string; href: string }[];
    corrigenda: { date: string; ref: string; href: string }[];
    editorialNotes: string[];
  };
  versions: ActVersionMeta[]; // Chronological
  nodes: Record<string, ProvisionTimeline>; // Keyed by canonical eId
  treeByVersion: Record<string, string[]>; // Ordered root canonical eIds in main body
  extraTreesByVersion?: Record<
    string,
    {
      attachments?: string[];
      entryIntoForce?: string[];
      conclusions?: string[];
    }
  >;
}

export interface ActVersionMeta {
  versionId: string; // "20230556" or "base" / "20180729"
  folderName: string; // "fin@" or "fin@20230556"
  isBase: boolean;
  dateConsolidated: string;
  dateEntryIntoForce?: string; // Joined from finlex:amendedBy
  amendingActLabel?: string; // e.g. "556/2023"
  editorialNote?: string; // e.g. "muutt. 114 §:ää ja liitettä"
  stats: {
    added: number;
    modified: number;
    repealed: number;
    renumbered: number;
  };
}

export interface ProvisionTimeline {
  canonicalId: string; // e.g. "chp_5__sec_89__subsec_2"
  parentId: string | null;
  nodeType: ProvisionNodeType;
  variantOf?: string; // Set when sibling duplicate exists in multipleVersions XML
  revisions: ProvisionRevision[]; // Sparse: only appended when changed
}

export interface ProvisionRevision {
  versionId: string;
  rawEId: string;
  changeType: ChangeType;
  movedFromId?: string;
  blameVersion?: string; // finlex:originalVersion
  blameLabel?: string; // finlex:originalVersionLabel
  num?: string;
  heading?: string;
  text: string;
  blocks?: ContentBlock[];
  refs: ProvisionRef[];
  diffFromPrev?: DiffOp[];
  childIds: string[];
}

export interface CatalogEntry {
  workId: string;
  docNumber: string;
  title: string;
  eliUri: string;
  isInForce: boolean;
  dateIssued?: string;
  administrativeBranch?: string;
  typeStatute?: string;
  keywords: string[];
  versionCount: number;
  amendmentCount: number;
  latestVersionId: string;
  latestDate?: string;
  nodeCount: number;
  bundleFile: string; // e.g. "acts/2018_729.json.gz"
}
