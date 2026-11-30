// Document masking helpers. Pure string code so it runs in a worker, the page or tests. Zip handling lives in the app.

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unxml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const toxml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Plain text of a WordprocessingML part, one line per paragraph. Used for detection. */
export function docxText(xml: string): string {
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)]
    .map((p) => [...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((t) => unxml(t[1])).join(''))
    .join('\n');
}

/**
 * Replaces every `from` with its `to` inside each paragraph of a WordprocessingML part, even when Word split the
 * value across several runs. The replacement goes into the first run the value touches and the rest of the value is
 * removed from the later runs, so each run keeps its own formatting.
 */
export function replaceInDocxXml(xml: string, map: Record<string, string>): string {
  const keys = Object.keys(map).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!keys.length) return xml;
  const re = new RegExp(keys.map(escapeRe).join('|'), 'g');
  return xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (para) => {
    const nodes = [...para.matchAll(/(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g)];
    const texts = nodes.map((n) => unxml(n[2]));
    const full = texts.join('');
    const hits = [...full.matchAll(re)].map((m) => ({ s: m.index!, e: m.index! + m[0].length, to: map[m[0]] }));
    if (!hits.length) return para;
    let pos = 0;
    const out = texts.map((t) => {
      let s = '';
      for (let i = 0; i < t.length; i++, pos++) {
        const h = hits.find((x) => pos >= x.s && pos < x.e);
        if (!h) s += t[i];
        else if (pos === h.s) s += h.to;
      }
      return s;
    });
    let k = 0;
    return para.replace(/(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g, (_m, open: string, _t, close: string) => {
      const o = open.includes('xml:space') ? open : open.replace('<w:t', '<w:t xml:space="preserve"');
      return o + toxml(out[k++]) + close;
    });
  });
}

/** The part names in a .docx that hold body text. */
export const DOCX_TEXT_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
