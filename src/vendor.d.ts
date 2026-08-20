// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * mammoth ships types for its Node entry point but not for the browser bundle,
 * and the browser bundle is the one we need: it is the build that carries
 * @xmldom/xmldom, which is why mammoth works inside a worker at all where
 * DOMParser does not exist.
 *
 * Only the two members actually used are declared, so a typo in a third one is
 * still a compile error rather than an `any`.
 */
declare module 'mammoth/mammoth.browser.js' {
  export interface ConvertResult {
    value: string;
    messages: { type: string; message: string }[];
  }
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<ConvertResult>;
  const mammoth: { convertToHtml: typeof convertToHtml };
  export default mammoth;
}
