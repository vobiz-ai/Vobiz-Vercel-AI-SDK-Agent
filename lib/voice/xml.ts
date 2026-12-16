/** Builds the VobizXML documents the phone agent returns. */

export const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string);

const doc = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${body}\n</Response>\n`;

export interface GatherOptions {
  publicUrl: string;
  language: string;
  /** What to say before listening. */
  say: string;
}

/**
 * Says `say`, then listens for speech and posts it to /api/voice/turn.
 * With no speech, Vobiz moves on to the Redirect, which asks again.
 * Gather's timeout attribute is executionTimeout (5-60 s), counted after the nested Speak.
 */
export function gatherXml({ publicUrl, language, say }: GatherOptions): string {
  const action = escapeXml(`${publicUrl}/api/voice/turn`);
  const retry = escapeXml(`${publicUrl}/api/voice/answer?noinput=1`);
  const lang = escapeXml(language);
  return doc(
    `  <Gather inputType="speech" action="${action}" method="POST" language="${lang}" speechEndTimeout="auto" executionTimeout="15">\n` +
      `    <Speak language="${lang}">${escapeXml(say)}</Speak>\n` +
      `  </Gather>\n` +
      `  <Redirect method="POST">${retry}</Redirect>`,
  );
}

/** Says `say` and ends the call. */
export function hangupXml(say: string, language: string): string {
  return doc(`  <Speak language="${escapeXml(language)}">${escapeXml(say)}</Speak>\n  <Hangup/>`);
}

/** Phone-friendly text: no markdown, no URLs read out character by character, bounded length. */
export function toSpeech(text: string, maxChars = 400): string {
  let t = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[*_`#>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > maxChars) {
    const cut = t.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    t = end > maxChars / 2 ? cut.slice(0, end + 1) : `${cut.trimEnd()}...`;
  }
  return t;
}
