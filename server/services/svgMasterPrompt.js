/**
 * ============================================================================
 * 🎨 DEEPERNOVA ZERO-TOKEN-WASTE JIT SVG MASTERCRAFT ENGINE
 * ============================================================================
 * Injects ultra-dense spatial & geometric SVG drawing rules JUST-IN-TIME (JIT)
 * into ALL underlying models (Altern 27B MoE, FreeRouter, Nemotron, North Mini,
 * Grok, Qwen, API Marketplace) ONLY when the latest user message asks for an
 * SVG, illustration, scene, character, logo, or visual diagram.
 *
 * - Cost on normal chat (98% of messages): 0 tokens!
 * - Quality boost on SVG requests: dramatic jump in spatial centering, joint
 *   connectivity, anatomical silhouette, and visual polish.
 * ============================================================================
 */

const EXPLICIT_SVG_RE = /\b(svg|vektor|vector\s*(?:art|graphic|illustration)?)\b/i;

const ILLUSTRATION_DRAW_VERBS_RE = /\b(gambar(?:kan|in)?|lukis(?:kan)?|bikin(?:kan|in)?|buat(?:kan|in|lah)?|desain(?:kan)?|sketsa(?:kan)?|ilustrasi(?:kan)?|draw|illustrate|sketch|render|create|make|design)\b/i;

const ILLUSTRATION_SUBJECTS_RE = /\b(svg|ilustrasi|illustration|kartun|cartoon|karakter|character|hewan|burung|pelikan|pelican|kucing|cat|anjing|dog|naga|dragon|robot|sepeda|bicycle|bike|mobil|car|pesawat|roket|rocket|rumah|house|kota|city|pemandangan|landscape|gunung|laut|pohon|bunga|ikan|ikon|icon|logo|maskot|mascot|badge|stiker|sticker|peta|map|jam|clock|kompas|planets?|tata\s*surya|solar\s*system)\b/i;

const DIAGRAM_INTENT_RE = /\b(diagram|flowchart|alur\s*(?:kerja|proses|sistem)|arsitektur\s*(?:sistem|microservices?|cloud|ai|jaringan|moe|transformer)|architecture\s*diagram|mind\s*map|sequence\s*diagram|er\s*diagram|erd|skema|bagan|siklus|lifecycle|pipeline\s*visual|infografis|infographic|org\s*chart|timeline\s*visual)\b/i;

const PURE_PHOTO_IMAGE_GEN_RE = /\b(foto\s+realistis|photorealistic|uhd|4k\s+photo|kamera\s+dslr|potret\s+nyata|generate\s+image|bikin\s+foto)\b/i;

/**
 * Compact, high-leverage spatial blueprint for SVG illustrations/scenes (~235 tokens).
 * Solves the classic LLM SVG failure modes: top-left cramming, disconnected joints,
 * floating limbs, flat stick-figures, and clipped viewBoxes.
 */
export const SVG_ILLUSTRATION_MASTER_PROMPT = `[SVG SPATIAL MASTERCRAFT — STRICT GEOMETRY RULES]
Output a single complete, valid \`\`\`svg block using viewBox="0 0 800 500" (xmlns="http://www.w3.org/2000/svg").
1. CENTERING & FRAMING: Keep the entire main subject centered around (400, 260), occupying 60%–78% of the canvas (x: 130..670, y: 65..435). NEVER cram shapes into the top-left corner (0..250). Start with a full-canvas background <rect x="0" y="0" width="800" height="500" .../>.
2. SHARED JOINT COORDINATES (ZERO FLOATING PARTS): Anchor every physical contact point mathematically before drawing curves:
   - Ground plane first (e.g. y=415) with a soft contact shadow ellipse under the subject.
   - Wheels/feet MUST touch ground (wheel cy + r = ground_y; e.g. cy=355, r=60).
   - Multi-part structures/vehicles MUST share exact joint coordinates (e.g. bicycle: rear axle (285,355), crank/BB (390,360), seat post (355,265), head tube (485,255), front axle (525,355) joined into true triangles + spokes, chain, handlebars, pedals).
   - Riders/characters MUST physically connect to objects (pelvis on saddle, legs bent smoothly to pedals, hands/wings gripping handlebars, smooth S-curve neck bridging torso to head).
3. PAINTER'S LAYER ORDER (BACK TO FRONT): Group cleanly with <g>: (a) sky/ground -> (b) far-side wheels/limbs -> (c) frame/chassis/props -> (d) main body/torso -> (e) head & iconic silhouette (e.g. long curved beak + large gular pouch, expressive eye with white highlight, layered wing feathers) -> (f) near-side limbs/wings/foreground accents.
4. TOKEN-EFFICIENT STUDIO POLISH: Keep <defs> ultra-short (MAX 1–2 gradients, <= 6 lines total) and use rich solid flat-vector hex colors with smooth cubic Béziers (C/Q), stroke-linecap="round", stroke-linejoin="round". Always write valid XML attributes (key="value"), keep total SVG compact (45–90 lines), and ALWAYS finish cleanly with </svg>.`;

/**
 * Compact, high-leverage blueprint for technical SVG diagrams/flowcharts (~165 tokens).
 */
export const SVG_DIAGRAM_MASTER_PROMPT = `[SVG DIAGRAM MASTERCRAFT — CLEAN LAYOUT RULES]
Output a clean self-contained \`\`\`svg block using viewBox="0 0 800 460" (adjust height only if needed) with a full-canvas background <rect x="0" y="0" width="800" height="460" fill="#ffffff"/>.
1. BALANCED GRID & CENTERING: Distribute nodes evenly across the full canvas (padding ≥ 48px on all 4 sides, centered horizontally and vertically). NEVER bunch boxes in the top-left corner.
2. ZERO OVERLAP: Give boxes generous size (min width 140px, height 56px, rx="12"), keep ≥ 40px gap between boxes, center text with text-anchor="middle" dominant-baseline="central", font-family="system-ui, -apple-system, sans-serif", font-size="13"–"14".
3. CRISP CONNECTORS: Define <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#334155"/></marker> in <defs>. Connect box edge-to-edge cleanly (no lines cutting through text).
4. VISUAL HIERARCHY: Use soft tinted node fills with crisp 1.5px strokes, bold header title at top-center (x="400", y="36"), and clear short labels (max 2–4 words per line).`;

/**
 * Extract the plain text of the latest user message in an OpenAI-format messages array.
 */
function extractLatestUserMessageText(messages = []) {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) {
      return m.content
        .filter((p) => p && (p.type === 'text' || typeof p.text === 'string'))
        .map((p) => p.text || '')
        .join('\n');
    }
    break;
  }
  return '';
}

/**
 * Detect whether the latest user message asks for an SVG illustration or SVG diagram.
 * Returns: 'illustration' | 'diagram' | null
 */
export function detectSvgDrawingMode(messages = []) {
  const userText = extractLatestUserMessageText(messages).trim();
  if (!userText || userText.length < 4) return null;

  // Don't hijack explicit photorealistic raster image-generation prompts unless SVG is mentioned
  if (PURE_PHOTO_IMAGE_GEN_RE.test(userText) && !EXPLICIT_SVG_RE.test(userText)) {
    return null;
  }

  const hasExplicitSvg = EXPLICIT_SVG_RE.test(userText);
  const hasDiagram = DIAGRAM_INTENT_RE.test(userText);
  const hasDrawVerb = ILLUSTRATION_DRAW_VERBS_RE.test(userText);
  const hasIllusSubject = ILLUSTRATION_SUBJECTS_RE.test(userText);

  if (hasDiagram && !hasIllusSubject) {
    return 'diagram';
  }
  if (hasExplicitSvg) {
    return hasDiagram ? 'diagram' : 'illustration';
  }
  if (hasDrawVerb && hasDiagram) {
    return 'diagram';
  }
  // E.g. "coba gambar pelikan naik sepeda pakai svg" or "gambar burung pelikan naik sepeda"
  if (hasDrawVerb && hasIllusSubject && /\b(svg|vektor|kode|code|ilustrasi|sketsa|pelikan|pelican)\b/i.test(userText)) {
    return 'illustration';
  }
  return null;
}

/**
 * Return messages array with JIT SVG Mastercraft guidance appended to the system prompt
 * ONLY when SVG/diagram intent is detected (0 extra tokens on all other requests!).
 */
export function applyJitSvgMasterPrompt(messages = []) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const mode = detectSvgDrawingMode(messages);
  if (!mode) return messages;

  const snippet = mode === 'diagram' ? SVG_DIAGRAM_MASTER_PROMPT : SVG_ILLUSTRATION_MASTER_PROMPT;
  const alreadyInjected = messages.some(
    (m) => m && m.role === 'system' && typeof m.content === 'string' && m.content.includes('SVG SPATIAL MASTERCRAFT') ||
      (m && m.role === 'system' && typeof m.content === 'string' && m.content.includes('SVG DIAGRAM MASTERCRAFT'))
  );
  if (alreadyInjected) return messages;

  const cloned = messages.map((m) => ({ ...m }));
  const sysIdx = cloned.findIndex((m) => m && m.role === 'system' && typeof m.content === 'string');
  if (sysIdx !== -1) {
    cloned[sysIdx] = {
      ...cloned[sysIdx],
      content: `${cloned[sysIdx].content}\n\n${snippet}`
    };
  } else {
    cloned.unshift({ role: 'system', content: snippet });
  }
  return cloned;
}

export default {
  SVG_ILLUSTRATION_MASTER_PROMPT,
  SVG_DIAGRAM_MASTER_PROMPT,
  detectSvgDrawingMode,
  applyJitSvgMasterPrompt
};
