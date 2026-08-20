// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/** How a printed page number was recovered, per page. */
export type PageSource =
  /** Harvested off the page and corroborated by the file's own labels. */
  | 'both'
  /** Harvested off the page; the file gives no believable labels here. */
  | 'folio'
  /** From the file's own labels, which passed the degeneracy filter. */
  | 'label'
  /** Harvested and laballed values disagree. Reported, never used to accuse. */
  | 'conflict'
  /** Nothing was recovered. Sheet index only. */
  | 'none';

/** The document-level summary of how its pages are numbered. */
export type PageProvenance = 'folio-corroborated' | 'folio' | 'labels' | 'folio-contested' | 'sheet';

export interface SourcePage {
  /** 1-based index of the sheet in the file. */
  sheet: number;
  /** Offset into the source's raw text where this page's text begins. */
  start: number;
  /** Printed page number as displayed, e.g. "14" or "xii". Null when unrecovered. */
  printed: string | null;
  /** Where `printed` came from. */
  from: PageSource;
  /** The folio read off the page, when one was read. */
  folio: string | null;
  /** What getPageLabels() claimed, when it claimed anything believable. */
  labelled: string | null;
  /** Characters extracted from this sheet. */
  chars: number;
  /** True when the sheet yielded no text but does paint an image. */
  imageOnly: boolean;
}

export type SourceKind = 'pdf' | 'docx' | 'epub' | 'text';

export interface ExtractedSource {
  id: number;
  name: string;
  kind: SourceKind;
  bytes: number;
  /** Continuous, reading-ordered text. Page boundaries live in `pages`, never here. */
  text: string;
  pages: SourcePage[];
  provenance: PageProvenance;
  /**
   * True when the file has too little text to search. Such a source can never
   * produce a NOT FOUND — it is structurally excluded from that census.
   */
  unsearchable: boolean;
  /** Repeating running heads and folios removed before assembly. */
  runningLinesDropped: number;
  /** Populated when extraction failed outright. */
  error?: string;
  /** Human-readable note about how pages were numbered, shown in the preflight. */
  pageNote: string;
}

/** A quotation lifted out of the draft. */
export interface DraftQuote {
  id: number;
  /** The quotation exactly as it appears in the draft, delimiters removed. */
  text: string;
  /** Offsets into the draft's raw text, delimiters included. */
  start: number;
  end: number;
  /** How it was recognised. */
  via: 'double' | 'single' | 'guillemet' | 'cjk' | 'blockquote' | 'marked';
  /** Segments after splitting on internal ellipses. */
  segments: string[];
  /** A pinpoint locator found next to the quotation, e.g. "p. 14". */
  pinpoint: Pinpoint | null;
  /** Filename fragment the draft attributes the quote to, when one is adjacent. */
  attributedTo: string | null;
}

export interface Pinpoint {
  raw: string;
  kind: 'page' | 'paragraph' | 'section';
  value: number;
  /** True when the locator was written in roman numerals. */
  roman: boolean;
}

export type MatchClass =
  | 'exact'
  | 'exact-ellipsis'
  | 'near'
  | 'altered'
  | 'elsewhere'
  | 'not-found'
  /** Not in the files that could be read, while another file could not be. */
  | 'unreadable'
  | 'not-checked';

export interface WordEdit {
  kind: 'same' | 'orthographic' | 'substitution' | 'insertion' | 'deletion';
  /** Word as written in the draft's quotation. */
  quote: string | null;
  /** Word as extracted from the source. */
  source: string | null;
}

export interface QuoteResult {
  quoteId: number;
  cls: MatchClass;
  /** Set when every edit is a spelling difference. */
  orthographic: boolean;
  sourceId: number | null;
  sheet: number | null;
  printedPage: string | null;
  provenance: PageProvenance | null;
  /** Word-level edit count against the best match. */
  wordEdits: number;
  /** Words in the quotation, after ellipsis splitting. */
  quoteWords: number;
  /** The matched span, as extracted, with context either side. */
  context: { before: string; matched: string; after: string } | null;
  diff: WordEdit[];
  /** True when a pinpoint was given, a printed page was recovered, and they differ. */
  pinpointMismatch: boolean;
  /** Why this quotation was not checked, when it was not. */
  skipped: string | null;
  /** Every source searched, for the NOT FOUND escape hatch. */
  searched: { name: string; chars: number; unsearchable: boolean }[];
}

export interface Identifier {
  raw: string;
  kind: 'doi' | 'pmid' | 'arxiv' | 'isbn';
  value: string;
  /** Offset into the draft's raw text. */
  start: number;
  /** Title asserted next to the identifier in the draft, when one is discernible. */
  assertedTitle: string | null;
}

export type IdentifierVerdict =
  | 'match'
  | 'title-mismatch'
  | 'year-mismatch'
  | 'author-mismatch'
  | 'unresolvable'
  | 'rate-limited'
  | 'not-checked';

export interface IdentifierResult {
  identifier: Identifier;
  verdict: IdentifierVerdict;
  resolvedTitle: string | null;
  resolvedYear: number | null;
  resolvedAuthor: string | null;
  registry: string | null;
}
