// ============================================================
// Deepernova AI ChatBot — Pure Text, Table, Chart & Code Utilities
// ============================================================
import React from 'react';

// Code Structure Parser - untuk menampilkan struktur kode seperti tree
export const parseCodeStructure = (code, language) => {
  if (!code) return null;
  const lines = code.split('\n');
  const structure = [];

  if (language === 'json') {
    try {
      const parsed = JSON.parse(code);
      const buildTree = (obj, depth = 0) => {
        const items = [];
        if (typeof obj === 'object' && obj !== null) {
          Object.entries(obj).forEach(([key, value]) => {
            if (typeof value === 'object' && value !== null) {
              items.push({
                type: 'object',
                label: key,
                depth,
                hasChildren: true,
                value: value
              });
              items.push(...buildTree(value, depth + 1));
            } else {
              items.push({
                type: 'property',
                label: key,
                value: value,
                depth
              });
            }
          });
        }
        return items;
      };
      return buildTree(parsed);
    } catch (_e) {
      return null;
    }
  }

  if (['javascript', 'js', 'typescript', 'ts', 'java'].includes(language)) {
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      const depth = (line.match(/^\s*/)[0].length / 2);

      if (trimmed.match(/^(async\s+)?function\s+(\w+)|^const\s+(\w+)\s*=\s*(\(|async\s*\()|^class\s+(\w+)/)) {
        const match = trimmed.match(/function\s+(\w+)|const\s+(\w+)|class\s+(\w+)/);
        const name = match[1] || match[2] || match[3];
        structure.push({ type: 'function', label: name, line: idx + 1, depth });
      }

      if (trimmed.match(/^class\s+(\w+)/)) {
        const match = trimmed.match(/class\s+(\w+)/);
        structure.push({ type: 'class', label: match[1], line: idx + 1, depth });
      }

      if (trimmed.match(/^\w+\s*\(\s*\)/)) {
        const match = trimmed.match(/(\w+)\s*\(/);
        structure.push({ type: 'method', label: match[1], line: idx + 1, depth });
      }
    });
  }

  if (language === 'python') {
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      const depth = (line.match(/^\s*/)[0].length / 2);

      if (trimmed.match(/^def\s+(\w+)/)) {
        const match = trimmed.match(/def\s+(\w+)/);
        structure.push({ type: 'function', label: match[1], line: idx + 1, depth });
      }

      if (trimmed.match(/^class\s+(\w+)/)) {
        const match = trimmed.match(/class\s+(\w+)/);
        structure.push({ type: 'class', label: match[1], line: idx + 1, depth });
      }
    });
  }

  return structure.length > 0 ? structure : null;
};

export const unescapeHtmlEntities = (text) => {
  if (!text) return '';
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'");
};

export const renderHighlightedCode = (highlightedHtml) => {
  if (!highlightedHtml) return null;

  const elements = [];
  let lastIndex = 0;

  const spanRegex = /<span class="hl-(\w+)">([\s\S]*?)<\/span>/g;
  let match;

  while ((match = spanRegex.exec(highlightedHtml)) !== null) {
    if (match.index > lastIndex) {
      const raw = highlightedHtml.substring(lastIndex, match.index);
      elements.push(
        <React.Fragment key={`txt-${lastIndex}`}>
          {unescapeHtmlEntities(raw)}
        </React.Fragment>
      );
    }

    elements.push(
      <span key={`tok-${match.index}`} className={`hl-${match[1]}`}>
        {unescapeHtmlEntities(match[2])}
      </span>
    );

    lastIndex = spanRegex.lastIndex;
  }

  if (lastIndex < highlightedHtml.length) {
    const raw = highlightedHtml.substring(lastIndex);
    elements.push(
      <React.Fragment key={`txt-${lastIndex}`}>
        {unescapeHtmlEntities(raw)}
      </React.Fragment>
    );
  }

  return elements;
};

// Extract Agentic Steps from message text, search state, and tools
export const extractAgenticSteps = (text, isGenerating, isSearching, sources, userPrompt = '') => {
  const steps = [];

  if (sources && sources.length > 0) {
    steps.push({
      title: 'Mencari referensi internet',
      desc: `Menemukan ${sources.length} sumber referensi terverifikasi melalui mesin pencari`,
      status: 'completed'
    });
  } else if (isSearching) {
    steps.push({
      title: 'Mencari informasi di internet...',
      desc: 'Menghubungkan ke mesin pencari Deepernova AI',
      status: 'in-progress'
    });
  }

  if (text) {
    const stepRegex = /\[STEP:\s*([^|\]]+)(?:\|\s*([^\]]+))?\]/gi;
    let match;
    while ((match = stepRegex.exec(text)) !== null) {
      steps.push({
        title: match[1].trim(),
        desc: match[2] ? match[2].trim() : '',
        status: 'completed'
      });
    }

    if (steps.length === 0 || (steps.length === 1 && sources && sources.length > 0)) {
      const sectionRegex = /(?:^|\n)(?:###?\s*|\*\*)?(\d+)\.\s*([^\n:]+)(?::|\n)?([\s\S]*?)(?=(?:\n(?:###?\s*|\*\*)?\d+\.|\n\n###|$))/g;
      let secMatch;
      while ((secMatch = sectionRegex.exec(text)) !== null) {
        const title = secMatch[2].replace(/\*\*/g, '').trim();
        const snippet = secMatch[3].replace(/```[\s\S]*?```/g, '').replace(/[\*\#\`]/g, '').trim().slice(0, 140);
        if (title && title.length < 50) {
          steps.push({
            title: title,
            desc: snippet || 'Menyiapkan modul dan implementasi kode terstruktur',
            status: 'completed'
          });
        }
      }
    }

    const hasExplicitSteps = steps.some(s => s.title !== 'Mencari referensi internet' && s.title !== 'Mencari informasi di internet...');
    if (!hasExplicitSteps) {
      const combined = ((userPrompt || '') + ' ' + text).toLowerCase();
      if (combined.includes('html') || combined.includes('game') || combined.includes('clicker') || combined.includes('aplikasi') || combined.includes('web') || combined.includes('coding')) {
        steps.push({
          title: 'Menyiapkan ide proyek',
          desc: 'Memilih konsep proyek interaktif yang seru, responsif, dan siap dijalankan langsung di browser.',
          status: 'completed'
        });
        steps.push({
          title: 'Menyusun logika game & alur data',
          desc: 'Merancang sistem state, skor, event klik, multiplier, dan mekanisme interaksi pengguna.',
          status: 'completed'
        });
        steps.push({
          title: 'Merancang fitur toko & visual UI',
          desc: 'Mengonfigurasi tema visual modern, elemen berpendar, dan komponen interaktif.',
          status: isGenerating ? 'in-progress' : 'completed'
        });
      } else if (text.includes('```')) {
        steps.push({
          title: 'Menganalisis kebutuhan & algoritma',
          desc: 'Memetakan alur pemecahan masalah dan struktur data pemrograman yang optimal.',
          status: 'completed'
        });
        steps.push({
          title: 'Menulis sintaks & implementasi kode',
          desc: 'Menyusun fungsi yang bersih, teruji, dan terdokumentasi rapi.',
          status: isGenerating ? 'in-progress' : 'completed'
        });
      } else if (text.length > 50) {
        steps.push({
          title: 'Memahami konteks pertanyaan',
          desc: 'Menganalisis inti kebutuhan pengguna dan merumuskan jawaban yang akurat.',
          status: 'completed'
        });
        steps.push({
          title: 'Menyusun penjelasan komprehensif',
          desc: 'Menyajikan informasi terstruktur dengan gaya bahasa alami dan mudah dipahami.',
          status: isGenerating ? 'in-progress' : 'completed'
        });
      }
    }
  } else if (isGenerating) {
    const promptLower = (userPrompt || '').toLowerCase();
    if (promptLower.includes('game') || promptLower.includes('buat') || promptLower.includes('coding') || promptLower.includes('code')) {
      steps.push({
        title: 'Menyiapkan ide proyek',
        desc: 'Memilih konsep proyek dan arsitektur kode terbaik...',
        status: 'completed'
      });
      steps.push({
        title: 'Menyusun logika & alur sistem',
        desc: 'Merancang algoritma dan alur interaktivitas...',
        status: 'in-progress'
      });
    } else {
      steps.push({
        title: 'Menganalisis permintaan',
        desc: 'Memproses instruksi dan merancang respon terbaik...',
        status: 'in-progress'
      });
    }
  }

  if (isGenerating) {
    if (!steps.some(s => s.status === 'in-progress')) {
      steps.push({
        title: 'Menyusun respon cerdas...',
        desc: 'Memvalidasi artefak dan menyempurnakan jawaban akhir',
        status: 'in-progress'
      });
    }
  } else if (steps.length > 0) {
    steps.push({
      title: 'Selesai',
      desc: 'Semua langkah tugas telah selesai dijalankan',
      status: 'completed'
    });
  }

  return steps;
};

export const parseStreamingText = async (response) => {
  if (!response?.body) {
    try {
      const text = await response.text();
      return text ? text.trim() : '';
    } catch {
      return '';
    }
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonStr = line.slice(6).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          const json = JSON.parse(jsonStr);
          if (json.choices?.[0]?.delta?.content) {
            text += json.choices[0].delta.content;
          }
        } catch (_e) {
          // ignore parse errors for partial chunks
        }
      }
    }

    if (buffer.startsWith('data: ')) {
      const jsonStr = buffer.slice(6).trim();
      if (jsonStr && jsonStr !== '[DONE]') {
        try {
          const json = JSON.parse(jsonStr);
          if (json.choices?.[0]?.delta?.content) {
            text += json.choices[0].delta.content;
          }
        } catch (_e) {
          // ignore final parse errors
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!text.trim()) {
    try {
      const fallbackText = await response.text();
      return fallbackText ? fallbackText.trim() : '';
    } catch {
      return '';
    }
  }

  return text.trim();
};

export const sanitizeWelcomeText = (text) => {
  if (!text) return '';
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
};

export const ensurePerfectTable = (text) => {
  if (!text || typeof text !== 'string' || !text.includes('|')) return text;

  const lines = text.split('\n');
  const resultLines = [];
  let inTable = false;
  let currentTableRows = [];

  const isTableSeparator = (str) => {
    const trimmed = String(str || '').trim();
    return trimmed.length > 0 && /^[\s|:\-]+$/.test(trimmed) && trimmed.includes('-');
  };

  const flushTable = () => {
    if (currentTableRows.length === 0) return;

    const countPipes = (row) => (row.match(/\|/g) || []).length;

    let maxPipes = 0;
    for (const row of currentTableRows) {
      const trimmed = row.trim();
      const isSep = isTableSeparator(trimmed);
      if (!isSep) {
        let tempRow = trimmed;
        if (!tempRow.startsWith('|')) tempRow = '| ' + tempRow;
        if (!tempRow.endsWith('|')) tempRow = tempRow + ' |';
        const pCount = countPipes(tempRow);
        if (pCount > maxPipes) {
          maxPipes = pCount;
        }
      }
    }

    let header = currentTableRows[0].trim();
    if (!header.startsWith('|')) header = '| ' + header;
    if (!header.endsWith('|')) header = header + ' |';
    const headerPipes = countPipes(header);

    const expectedPipes = Math.max(maxPipes, headerPipes);

    if (expectedPipes < 2) {
      resultLines.push(...currentTableRows);
      currentTableRows = [];
      inTable = false;
      return;
    }

    currentTableRows[0] = header;

    let hasSeparator = false;
    if (currentTableRows.length > 1) {
      const secondRow = currentTableRows[1].trim();
      const isSep = isTableSeparator(secondRow);
      if (isSep) {
        hasSeparator = true;
        const sepParts = [];
        for (let c = 0; c < expectedPipes - 1; c++) {
          sepParts.push(' --- ');
        }
        currentTableRows[1] = '|' + sepParts.join('|') + '|';
      }
    }

    if (!hasSeparator) {
      const sepParts = [];
      for (let c = 0; c < expectedPipes - 1; c++) {
        sepParts.push(' --- ');
      }
      const newSeparator = '|' + sepParts.join('|') + '|';
      currentTableRows.splice(1, 0, newSeparator);
    }

    for (let r = 0; r < currentTableRows.length; r++) {
      let row = currentTableRows[r].trim();
      if (isTableSeparator(row)) continue;

      if (!row.startsWith('|')) row = '| ' + row;
      if (!row.endsWith('|')) row = row + ' |';

      const rowPipes = countPipes(row);
      if (rowPipes < expectedPipes) {
        const diff = expectedPipes - rowPipes;
        row = row.slice(0, -1) + ' |'.repeat(diff);
      } else if (rowPipes > expectedPipes) {
        const cells = row.split('|').map(c => c.trim()).filter((_, idx) => idx > 0 && idx < expectedPipes);
        row = '| ' + cells.join(' | ') + ' |';
      }
      currentTableRows[r] = row;
    }

    resultLines.push(...currentTableRows);
    currentTableRows = [];
    inTable = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('|')) {
      inTable = true;
      currentTableRows.push(line);
    } else {
      if (inTable) flushTable();
      resultLines.push(line);
    }
  }

  if (inTable) flushTable();

  return resultLines.join('\n');
};

export const isLikelyImageUrl = (rawUrl = '') => {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  if (/^data:image\//i.test(url)) return true;
  return (
    /(\.(?:jpe?g|png|webp|gif|svg|avif|bmp|tiff?)(?:[?#][^\s)\]]*)?$)/i.test(url) ||
    /(?:gstatic\.com\/images|googleusercontent\.com|\/images\?q=tbn:|encrypted-tbn|\/api\/images\/|\/generated-|\/watermarked-|pollinations\.ai\/prompt|oaidalleapiprod|replicate\.delivery|fal\.media|fal-cdn|images\.unsplash\.com|images\.pexels\.com|cdn\.pixabay\.com|i\.imgur\.com|media\.giphy\.com|upload\.wikimedia\.org\/wikipedia\/[^/]+\/thumb\/|ytimg\.com\/vi\/|i\.ytimg\.com|pbs\.twimg\.com\/media\/)/i.test(url) ||
    /[?&](?:format|fm|ext|output|type)=(?:jpe?g|png|webp|gif|avif)\b/i.test(url)
  );
};

export const isImageLabelText = (rawLabel = '') => {
  const label = String(rawLabel || '').trim();
  if (!label) return false;
  return (
    /^\[?\s*(?:foto|gambar|image|photo|ilustrasi|visual|thumbnail|lihat\s*(?:foto|gambar)|encrypted(?:-tbn\d*)?)\s*#?\d*\s*\]?$/i.test(label)
  );
};

export const isValidRenderableImageSrc = (rawSrc = '') => {
  const clean = String(rawSrc || '').trim();
  if (!clean || clean.length < 4) return false;
  if (/^(?:javascript:|vbscript:|about:|data:image\/svg|null$|undefined$|#$|\.\.\.$|url_foto$|url$)/i.test(clean)) {
    return false;
  }
  if (/^(?:https?:\/\/)/i.test(clean)) {
    if (/\s/.test(clean) || /\.php(?:[?#]|$)|\/ajax\/|\/rss\/articles\//i.test(clean)) return false;
    try {
      const parsed = new URL(clean);
      const host = parsed.hostname || '';
      return host.includes('.') && !host.endsWith('.') && host.split('.').pop().length >= 2;
    } catch {
      return false;
    }
  }
  if (/^(?:\/api\/|\/generated-|\/watermarked-|blob:|data:image\/)/i.test(clean)) {
    return !/\s/.test(clean);
  }
  return false;
};

const cleanImageAltText = (alt = '') => {
  let cleanAlt = String(alt || '').trim();
  cleanAlt = cleanAlt.replace(/^(?:foto|gambar|image)\s*#?\d*\s*[:\-]\s*/i, '').trim();
  if (
    /^(?:encrypted|image|foto|link|url|http|photo|ilustrasi|visual|lihat\s*(?:foto|gambar)|foto\s*#?\d*|gambar\s*#?\d*)$/i.test(cleanAlt) ||
    /^https?:\/\//i.test(cleanAlt)
  ) {
    return '';
  }
  return cleanAlt;
};

const normalizeCandidateImageUrl = (rawUrl = '') => {
  let url = String(rawUrl || '').replace(/&amp;/g, '&').trim();
  url = url.replace(/^<+|>+$/g, '').trim();
  if (/^(?:https?:\/\/|\/)/i.test(url) && /\s/.test(url)) {
    url = url.replace(/ /g, '%20');
  }
  return url;
};

export const normalizeInlineMarkdownImages = (text, options = {}) => {
  if (!text || typeof text !== 'string') return text || '';
  const { isStreaming = false, stripImages = false } = options || {};

  // Protect code fences and inline code spans even when normalizeInlineMarkdownImages is called standalone
  const codePlaceholders = [];
  const stashCode = (m) => {
    const token = `__IMG_NORM_CODE_${codePlaceholders.length}__`;
    codePlaceholders.push([token, m]);
    return token;
  };
  let res = text
    .replace(/```[\s\S]*?```|```[\s\S]*$/g, stashCode)
    .replace(/`[^`\n]+`/g, stashCode);

  // 0. Strip explicit [IMAGE_URL: ...] tags (both complete and truncated mid-stream)
  res = res.replace(/\[IMAGE_URL:\s*[^\]]*(?:\]|$)/gi, '');
  if (stripImages) {
    res = res.replace(/\[IMAGE_REQUEST:[\s\S]*?(?:\]|$)/gi, '');
  }

  // 1. Normalize HTML <img ...> tags into markdown images or strip broken/incomplete <img> tags
  res = res.replace(/<img\b([^>]*)>/gi, (match, attrs) => {
    if (stripImages) return '';
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const cleanUrl = normalizeCandidateImageUrl(srcMatch ? (srcMatch[1] || srcMatch[2] || srcMatch[3] || '') : '');
    if (!isValidRenderableImageSrc(cleanUrl)) return '';
    const cleanAlt = cleanImageAltText(altMatch ? (altMatch[1] || altMatch[2] || '') : '');
    return `![${cleanAlt}](${cleanUrl})`;
  });
  res = res.replace(/<img\b[^>]*$/gi, '');

  // 2. Sanitize existing markdown images ![alt](url) (remove invalid/empty URLs, or strip all if stripImages)
  res = res.replace(/!\[([^\]]*)\]\(([^)\n]*)\)/g, (match, alt, url) => {
    if (stripImages) return '';
    const cleanUrl = normalizeCandidateImageUrl(url);
    if (!isValidRenderableImageSrc(cleanUrl)) return '';
    const safeUrl = cleanUrl.replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `![${cleanImageAltText(alt)}](${safeUrl})`;
  });

  // Strip unclosed / truncated markdown image tags like ![Alt](https://...
  res = res.replace(/!\[[^\]]*\]\([^)\n]*$/gm, '');
  if (isStreaming) {
    res = res.replace(/!\[[^\]]*$/g, '');
    res = res.replace(/\[(?:IMAGE_REQUEST|IMAGE_URL):[^\]]*$/gi, '');
    res = res.replace(/\[(?:IMA|IMAG|IMAGE|IMAGE_R|IMAGE_RE|IMAGE_REQ|IMAGE_REQU|IMAGE_REQUE|IMAGE_REQUES|IMAGE_REQUEST|IMAGE_U|IMAGE_UR|IMAGE_URL)$/gi, '');
  }

  // 3. Convert standard markdown links pointing to images or image-label anchors into markdown image syntax ![]()
  res = res.replace(
    /(?<!!)\[([^\]]*)\]\(([^)\n]+)\)/gi,
    (match, alt, url) => {
      const cleanUrl = normalizeCandidateImageUrl(url);
      const isImgTarget = isLikelyImageUrl(cleanUrl) || isImageLabelText(alt);
      if (!isImgTarget) return match;
      if (stripImages || !isValidRenderableImageSrc(cleanUrl)) return '';
      const safeUrl = cleanUrl.replace(/\(/g, '%28').replace(/\)/g, '%29');
      return `![${cleanImageAltText(alt)}](${safeUrl})`;
    }
  );

  // Strip unclosed image-label markdown links at line end (e.g. [Foto](https://...)
  res = res.replace(/(?<!!)\[([^\]]*)\]\(([^)\n]*)$/gm, (match, alt, url) => {
    return isImageLabelText(alt) || isLikelyImageUrl(url) ? '' : match;
  });

  // 4. Remove redundant raw image URLs immediately following an image tag (e.g. ![Alt](url) (url))
  res = res.replace(
    /(!\[[^\]]*\]\([^)]+\))[ \t]*(?:\n[ \t]*)?(?:\(|\[|<)?((?:https?:\/\/|\/api\/images\/)[^\s)\]>]+)(?:\)|\]|>)?/gi,
    (match, imgTag, trailingUrl) => (isLikelyImageUrl(trailingUrl) || imgTag.includes(trailingUrl) ? imgTag : match)
  );

  // 5. Convert standalone labeled photo lines like "Foto: https://..." or "- Gambar 1: (https://...)"
  res = res.replace(
    /^([ \t]*(?:[-*•]\s+|\d+\.\s+)?)?(?:Foto|Gambar|Image|Photo|Ilustrasi|Visual|Link\s*(?:Foto|Gambar|Image))\s*(?:#?\d+)?\s*[:\-]\s*(?:<|\()?((?:https?:\/\/|\/api\/images\/)[^\s<>)\]]+)(?:>|\))?[ \t]*$/gmi,
    (match, prefix, url) => {
      const cleanUrl = normalizeCandidateImageUrl(url);
      if (stripImages || !isValidRenderableImageSrc(cleanUrl)) return '';
      return `${prefix || ''}![](${cleanUrl})`;
    }
  );

  // 6. Convert parenthesized or bare image URLs in text so ReactMarkdown handles them as figures (which hide on load failure)
  res = res.replace(
    /(?<![!\](\["'=a-zA-Z0-9_/])\(\s*(https?:\/\/[^\s()<>]+)\s*\)/gi,
    (match, url) => {
      const cleanUrl = normalizeCandidateImageUrl(url);
      if (!isLikelyImageUrl(cleanUrl)) return match;
      if (stripImages || !isValidRenderableImageSrc(cleanUrl)) return '';
      return `![](${cleanUrl})`;
    }
  );

  res = res.replace(
    /(?<![!(\["'=a-zA-Z0-9_/])(?:<)?(https?:\/\/[^\s<>()\[\]"`]+)(?:>)?/gi,
    (match, rawUrl) => {
      let clean = rawUrl;
      let trailingPunct = '';
      const punctMatch = clean.match(/([.,;!?]+)$/);
      if (punctMatch) {
        trailingPunct = punctMatch[1];
        clean = clean.slice(0, -trailingPunct.length);
      }
      const normalized = normalizeCandidateImageUrl(clean);
      if (!isLikelyImageUrl(normalized)) return match;
      if (stripImages || !isValidRenderableImageSrc(normalized)) return trailingPunct;
      return `![](${normalized})${trailingPunct}`;
    }
  );

  // 7. Strip stray citation bubbles for encrypted-tbn or gstatic
  res = res.replace(/\[\s*(?:encrypted|encrypted-tbn\d*)\s*\]\((https?:\/\/[^\)]+)\)/gi, (m, url) =>
    stripImages || !isValidRenderableImageSrc(url) ? '' : `![](${normalizeCandidateImageUrl(url)})`
  );

  if (stripImages) {
    res = res
      .replace(/^[ \t]*(?:[-*•]\s+|\d+\.\s+)?(?:Foto|Gambar|Image|Ilustrasi)\s*(?:#?\d+)?\s*[:\-]?[ \t]*$/gmi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  for (const [token, original] of codePlaceholders) {
    res = res.replace(token, original);
  }

  return res;
};

export const stripAllImageMarkdownAndRawLinks = (text = '') =>
  normalizeInlineMarkdownImages(text, { isStreaming: false, stripImages: true });

export const cleanResponseText = (text, options = {}) => {
  if (!text || typeof text !== 'string') return text || '';
  const { stripImages = false } = options || {};

  let cleaned = text;
  cleaned = cleaned.replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/<search(?:_request)?>[\s\S]*?<\/search(?:_request)?>/gi, '');
  cleaned = cleaned.replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|SUB_AGENT|AGENT_EXECUTE):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/<subagent(?:_orchestrate)?>[\s\S]*?<\/subagent(?:_orchestrate)?>/gi, '');
  cleaned = cleaned.replace(/\[(?:RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/<\/?reasoning>/gi, '');
  cleaned = cleaned.replace(/<(?:system|instructions?|rules?|internal)>[\s\S]*?<\/\s*(?:system|instructions?|rules?|internal)>\s*/gi, '');
  cleaned = cleaned.replace(/\[(?:IDENTITAS MUTLAK|WAKTU(?: &| DAN)? TANGGAL REAL-TIME(?: SAAT INI)?|ARAHAN KEPRIBADIAN MUTLAK|INFORMASI PLATFORM DEEPERNOVA|DIREKTIF(?: SISTEM)? MUTLAK|PETUNJUK SINTESIS|MODE DARURAT)[^\]]*\][^\n]*(?:\n|$)/gi, '');
  cleaned = cleaned.replace(/\[(?:IDENTITAS MUTLAK|WAKTU(?: &| DAN)? TANGGAL REAL-TIME)[^\]]*\]\s*/gi, '');

  const preserveCodeSections = (input) => {
    const map = new Map();
    let index = 0;
    const placeholder = (match) => {
      const key = `__CODE_SECTION_${index}__`;
      map.set(key, match);
      index += 1;
      return key;
    };
    const blockPreserved = input.replace(/```[\s\S]*?```|```[\s\S]*$/g, placeholder);
    const inlinePreserved = blockPreserved.replace(/`[^`\n]+`/g, placeholder);
    return { text: inlinePreserved, map };
  };

  const preserveTableSections = (input) => {
    const map = new Map();
    let index = 0;
    const lines = input.split('\n');
    const newLines = [];
    let currentTable = [];

    for (const line of lines) {
      if (line.includes('|')) {
        currentTable.push(line);
      } else {
        if (currentTable.length > 0) {
          const key = `__TABLE_SECTION_${index}__`;
          map.set(key, currentTable.join('\n'));
          index++;
          newLines.push(key);
          currentTable = [];
        }
        newLines.push(line);
      }
    }

    if (currentTable.length > 0) {
      const key = `__TABLE_SECTION_${index}__`;
      map.set(key, currentTable.join('\n'));
      newLines.push(key);
    }

    return { text: newLines.join('\n'), map };
  };

  const preserved = preserveCodeSections(cleaned);
  const preservedTable = preserveTableSections(preserved.text);
  let s = preservedTable.text;

  s = s.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<p>/gi, '\n')
    .replace(/<strong>(.*?)<\/strong>/gi, '**$1**')
    .replace(/<b>(.*?)<\/b>/gi, '**$1**')
    .replace(/<em>(.*?)<\/em>/gi, '*$1*');

  s = normalizeInlineMarkdownImages(s, { isStreaming: false, stripImages });
  s = s.replace(/<[^>]+>/g, '');

  s = s
    .replace(/\\r\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, ' ');

  s = s.replace(/^\s*(\*\*)?Jawaban:?(\*\*)?\s*\n?/i, '');
  s = s.replace(/^\s*(?:terima\s*kasih|makasih|thanks|thank\s*you)[^\n.!?]*(?:hasil\s*pencarian|pencariannya|informasi(?:nya)?|data\s*pencarian|search\s*results?)[^\n.!?]*[.!?\n]+\s*/i, '');
  s = s.replace(/^\s*(?:berdasarkan\s*(?:data|informasi|hasil)\s*pencarian\s*yang\s*(?:anda|kamu|telah)\s*(?:berikan|disediakan))[^\n.!?]*[,.:!?\n]+\s*/i, '');
  s = s.replace(/--\*\*/g, '').replace(/\*\*--/g, '');
  s = s.replace(/\n\s*[-*_]{3,}\s*\n/g, '\n\n---\n\n');
  s = s.replace(/([^\n#])\n(#{1,6}\s+)/g, '$1\n\n$2');
  s = normalizeInlineMarkdownImages(s, { isStreaming: false, stripImages });

  const rawLines = s.split('\n');
  const cleanedLines = [];
  let lastWasBlank = false;
  for (const ln of rawLines) {
    const trimmed = ln.trim();
    if (trimmed === '') {
      if (!lastWasBlank) {
        cleanedLines.push('');
        lastWasBlank = true;
      }
    } else {
      if (/^[-*_]{3,}$/.test(trimmed)) {
        cleanedLines.push('---');
      } else {
        cleanedLines.push(ln);
      }
      lastWasBlank = false;
    }
  }
  s = cleanedLines.join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');

  for (const [key, value] of preservedTable.map.entries()) {
    s = s.replace(key, ensurePerfectTable(value));
  }

  for (const [key, value] of preserved.map.entries()) {
    s = s.replace(key, value);
  }

  return s.trim();
};

export const sanitizeStreamingText = (text) => {
  if (!text || typeof text !== 'string') return text;

  let cleaned = text;
  cleaned = cleaned.replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(?:EXECUTE_SEARCH|SEARCH_REQUEST|SEARCH|WEB_SEARCH):[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/<search(?:_request)?>[\s\S]*?<\/search(?:_request)?>/gi, '');
  cleaned = cleaned.replace(/<search(?:_request)?>[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/\[(?:BROWSER_AGENT|OPEN_BROWSER|BROWSE_URL):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(?:BROWSER_AGENT|OPEN_BROWSER|BROWSE_URL):[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/\[(?:BROWSER_AG|BROWSE_)[A-Z_]*$/gi, '');
  cleaned = cleaned.replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|SUB_AGENT|AGENT_EXECUTE):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(?:SUBAGENT_ORCHESTRATE|ACTIVATE_SUBAGENT|SUBAGENT_REQUEST|SUB_AGENT|AGENT_EXECUTE):[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/\[(?:SUB|SUBA|SUBAG|SUBAGE|SUBAGEN|SUBAGENT|ACTIVATE_SUB|AGENT_EXEC)[A-Z_]*$/gi, '');
  cleaned = cleaned.replace(/<subagent(?:_orchestrate)?>[\s\S]*?<\/subagent(?:_orchestrate)?>/gi, '');
  cleaned = cleaned.replace(/<subagent(?:_orchestrate)?>[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/\[(?:RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(?:RECALL_MEMORY|SEARCH_MEMORY|SEARCH_SESSION):[\s\S]*$/gi, '');
  cleaned = cleaned.replace(/\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):[\s\S]*?\]/gi, '');
  cleaned = cleaned.replace(/\[(MEMORY_SAVE|MEMORY_UPDATE|MEMORY_DELETE|MEMORY_RECALL):[\s\S]*$/gi, '');

  const preserveCodeSections = (input) => {
    const map = new Map();
    let index = 0;
    const placeholder = (match) => {
      const key = `__STREAM_CODE_SECTION_${index}__`;
      map.set(key, match);
      index += 1;
      return key;
    };
    const blockPreserved = input.replace(/```[\s\S]*?```|```[\s\S]*$/g, placeholder);
    const inlinePreserved = blockPreserved.replace(/`[^`\n]+`/g, placeholder);
    return { text: inlinePreserved, map };
  };

  const preserved = preserveCodeSections(cleaned);
  let s = preserved.text;
  s = s.replace(/^\s*(\*\*)?Jawaban(\*\*)?\s*:?\s*/mi, '');
  s = s.replace(/^\s*(\*\*)?Jawaban(\*\*)?\s*$/gmi, '');
  s = s.replace(/^\s*\*\*Jawaban:\*\*\s*/gi, '');
  s = s.replace(/^\s*\*\*Jawaban:\s*/gi, '');
  s = s.replace(/^\s*\*\*Kesimpulan:\*\*\s*/gi, '');
  s = s.replace(/^\s*\*\*Kesimpulan:\s*/gi, '');
  s = s.replace(/^\s*Kesimpulan:\s*/gi, '');
  s = s.replace(/^\s*(?:terima\s*kasih|makasih|thanks|thank\s*you)[^\n.!?]*(?:hasil\s*pencarian|pencariannya|informasi(?:nya)?|data\s*pencarian|search\s*results?)[^\n.!?]*[.!?\n]+\s*/i, '');
  s = s.replace(/^\s*(?:berdasarkan\s*(?:data|informasi|hasil)\s*pencarian\s*yang\s*(?:anda|kamu|telah)\s*(?:berikan|disediakan))[^\n.!?]*[,.:!?\n]+\s*/i, '');
  s = s.replace(/--\*\*/g, '');
  s = s.replace(/\*\*--/g, '');
  s = s.replace(/[\u2012\u2013\u2014\u2015]+/g, '-');
  s = normalizeInlineMarkdownImages(s, { isStreaming: true });

  const streamingLines = s.split('\n');
  const formattedStreamingLines = [];
  for (let i = 0; i < streamingLines.length; i++) {
    const currentLine = streamingLines[i];
    const prevLine = i > 0 ? streamingLines[i - 1] : null;

    if (currentLine.includes('|')) {
      if (prevLine !== null && !prevLine.includes('|') && prevLine.trim() !== '') {
        formattedStreamingLines.push('');
      }
      formattedStreamingLines.push(currentLine);
    } else {
      if (prevLine !== null && prevLine.includes('|') && currentLine.trim() !== '') {
        formattedStreamingLines.push('');
      }
      const trimmed = currentLine.trim();
      if (/^[-*_]{3,}$/.test(trimmed)) {
        formattedStreamingLines.push('---');
      } else {
        formattedStreamingLines.push(currentLine.replace(/--+/g, '-'));
      }
    }
  }
  s = formattedStreamingLines.join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');

  for (const [key, value] of preserved.map.entries()) {
    s = s.replace(key, value);
  }

  return ensurePerfectTable(s);
};

export const detectChartType = (text) => {
  const lowerText = String(text || '').toLowerCase();
  // Strict explicit chart type matching ONLY — NEVER default generic prose ("statistik", "grafik", "piece", "recipe") to a pie chart!
  if (/\bpie[\s-]chart\b/.test(lowerText) || /\bdiagram\s+lingkaran\b/.test(lowerText)) return 'pie';
  if (/\bbar[\s-]chart\b/.test(lowerText) || /\bdiagram\s+batang\b/.test(lowerText)) return 'bar';
  if (/\bline[\s-]chart\b/.test(lowerText) || /\bdiagram\s+garis\b/.test(lowerText)) return 'line';
  if (/\bradar[\s-]chart\b/.test(lowerText)) return 'radar';
  if (/\binfografis\b|\binfographic\b/.test(lowerText)) return 'infographic';
  return null;
};

export const parseChartDataFromText = (text) => {
  const lines = String(text || '').split('\n');
  const data = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 120) continue;
    // Skip markdown headings or numbered tutorial steps ("1. Langkah pertama - 2026")
    if (/^#{1,6}\s/.test(line) || /^\d+[.)]\s/.test(line)) continue;
    // Match strict "Label: 45%" or "- Label: 1200" or "Label | 45.5"
    const match = line.match(/^[-•*]?\s*([A-Za-z0-9\u00c0-\u024f\s()\/&.-]{2,48}?)\s*[:|]\s*([\d.,]+)\s*(%)?$/);
    if (match && match[1] && match[2]) {
      const label = match[1].replace(/\*\*/g, '').trim();
      const rawNum = match[2].replace(/,/g, '.');
      // Avoid multi-dot strings like IP addresses or version numbers (e.g. 1.2.3)
      if ((rawNum.match(/\./g) || []).length > 1) continue;
      const value = parseFloat(rawNum);
      if (label && !Number.isNaN(value) && value >= 0 && !/^(tahun|year|versi|version|bab|pasal|halaman|step|langkah|no)$/i.test(label)) {
        data.push({ name: label, value });
      }
    }
  }

  return data.length >= 2 ? data : null;
};

export const _extractChartBlock = (text) => {
  const chartPatterns = [
    /\[CHART\]([\s\S]*?)\[\/CHART\]/gi,
    /```chart([\s\S]*?)```/gi,
    /\*\*(PIE CHART|BAR CHART|LINE CHART|RADAR|INFOGRAFIS)(.*?)\*\*([\s\S]*?)(?=\*\*|```|$)/gi,
  ];

  for (const pattern of chartPatterns) {
    const match = text.match(pattern);
    if (match) {
      return match[0];
    }
  }
  return null;
};

export const isExecutionLogLine = (line) => {
  if (!line) return false;
  const trimmed = line.trim();
  const patterns = [
    /^\[STEP \d+\/\d+\]/,
    /^📖 \[AGENT\]/,
    /^✅ \[AGENT\]/,
    /^⚠️\s*\[AGENT\]/,
    /^🔍/,
    /^📁/,
    /^📤/,
    /^🔧/,
    /^╔|^╚|^║/,
    /^: heartbeat$/i,
  ];
  return patterns.some((rx) => rx.test(trimmed));
};

export const removeExecutionLogLines = (text) => {
  return text
    .split(/\r?\n/)
    .filter((line) => !isExecutionLogLine(line))
    .join('\n');
};

export const removeDownloadStatusLines = (text) => {
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      return !/^(✅\s*(File siap|File ready)|📄\s*File:|⏱️\s*(Waktu|Time):)/i.test(trimmed);
    })
    .join('\n')
    .trim();
};

export const humanizeClientError = (errStr) => {
  if (!errStr) return "Terjadi kendala koneksi pada server AI. Silakan coba sesaat lagi.";
  const str = String(errStr).toLowerCase();

  if (str.includes("invalid api key") || str.includes("401") || str.includes("unauthorized")) {
    return "Akses kunci server AI sedang diperbarui oleh sistem. Silakan coba kembali beberapa saat lagi.";
  }
  if (str.includes("rate limit") || str.includes("429") || str.includes("too many requests")) {
    return "Server AI sedang menerima terlalu banyak lalu lintas. Silakan tunggu beberapa detik dan coba lagi.";
  }
  if (str.includes("timeout") || str.includes("took too long") || str.includes("deadline")) {
    return "Koneksi ke server AI terputus karena batas waktu respons terlampaui. Silakan coba kirim kembali pesan Anda.";
  }
  if (str.includes("quota") || str.includes("insufficient balance") || str.includes("billing")) {
    return "Batas penggunaan server AI saat ini telah habis. Silakan hubungi administrator.";
  }
  if (str.includes("key index") || str.includes("status 401") || str.includes("failed with status")) {
    return "Akses kunci server AI sedang diperbarui. Silakan coba sesaat lagi.";
  }
  return errStr;
};

/**
 * Natural, prompt-aware waiting messages so users see immediate contextual feedback
 * containing keywords from their actual prompt instead of a static "Merenungi...".
 */
export const buildContextualWaitingMessage = (userPrompt = '', elapsedMs = 0, language = 'id', phase = 'thinking') => {
  const raw = String(userPrompt || '').replace(/\s+/g, ' ').trim();
  const shortSnippet = raw
    ? (raw.length > 34 ? `${raw.slice(0, 32).trim()}...` : raw)
    : '';
  const quoted = shortSnippet ? `"${shortSnippet}"` : '';
  const stepIdx = Math.floor((elapsedMs || 0) / 2500);

  if (language === 'en') {
    if (phase === 'browser') {
      const list = quoted
        ? [`Opening Browser Agent to read pages about ${quoted}...`, `Extracting key facts for ${quoted}...`, `Verifying web content for ${quoted}...`]
        : ['Opening Browser Agent to inspect pages...', 'Extracting key facts...', 'Cross-checking web sources...'];
      return list[stepIdx % list.length];
    }
    if (phase === 'search') {
      const list = quoted
        ? [`Searching live sources about ${quoted}...`, `Collecting references for ${quoted}...`, `Comparing facts for ${quoted}...`]
        : ['Searching live sources...', 'Gathering relevant references...', 'Verifying facts...'];
      return list[stepIdx % list.length];
    }
    if (phase === 'agentic' || phase === 'subagent') {
      const list = quoted
        ? [`Planning autonomous execution for ${quoted}...`, `Orchestrating Sub-Agent workflow for ${quoted}...`, `Building & verifying output for ${quoted}...`]
        : ['Planning autonomous execution...', 'Orchestrating Sub-Agent workflow...', 'Verifying deliverables...'];
      return list[stepIdx % list.length];
    }
    const list = quoted
      ? [
          `AI is imagining an answer for ${quoted}...`,
          `Understanding the context of ${quoted}...`,
          `Composing a clear response for ${quoted}...`,
          `Refining details about ${quoted}...`
        ]
      : ['Thinking through your request...', 'Composing a clear response...', 'Refining the details...'];
    return list[stepIdx % list.length];
  }

  if (language === 'zh') {
    if (phase === 'browser') {
      return quoted ? `正在启动浏览器代理读取 ${quoted} 相关网页...` : '正在启动浏览器代理读取网页...';
    }
    if (phase === 'search') {
      return quoted ? `正在搜索关于 ${quoted} 的最新资料...` : '正在搜索实时参考资料...';
    }
    if (phase === 'agentic' || phase === 'subagent') {
      return quoted ? `正在自主编排并构建 ${quoted}...` : '正在执行多代理自主任务...';
    }
    const list = quoted
      ? [
          `正在构思关于 ${quoted} 的最佳回答...`,
          `正在理解 ${quoted} 的上下文...`,
          `正在为您整理关于 ${quoted} 的回复...`
        ]
      : ['正在思考您的问题...', '正在组织清晰回答...', '正在优化细节...'];
    return list[stepIdx % list.length];
  }

  if (phase === 'browser') {
    const list = quoted
      ? [
          `Peramban Agent sedang membaca halaman web untuk ${quoted}...`,
          `Sedang mengekstrak fakta akurat tentang ${quoted}...`,
          `Menyusun ringkasan dari halaman yang dibuka untuk ${quoted}...`
        ]
      : ['Peramban Agent sedang menjelajahi halaman...', 'Mengekstrak inti informasi halaman...', 'Menyusun ringkasan akurat...'];
    return list[stepIdx % list.length];
  }
  if (phase === 'search') {
    const list = quoted
      ? [
          `Sedang mencari sumber terbaru tentang ${quoted}...`,
          `Mengumpulkan referensi akurat untuk ${quoted}...`,
          `Memverifikasi fakta seputar ${quoted}...`
        ]
      : ['Sedang menelusuri web terbaru...', 'Mengumpulkan referensi relevan...', 'Memverifikasi kebenaran fakta...'];
    return list[stepIdx % list.length];
  }
  if (phase === 'agentic' || phase === 'subagent') {
    const list = quoted
      ? [
          `Mengaktifkan mode Agentic otonom untuk ${quoted}...`,
          `Merancang arsitektur & langkah kerja ${quoted}...`,
          `Menjalankan orkestrasi Sub-Agent untuk ${quoted}...`
        ]
      : ['Mengaktifkan eksekusi Agentic...', 'Merancang struktur solusi...', 'Menjalankan orkestrasi Sub-Agent...'];
    return list[stepIdx % list.length];
  }

  const list = quoted
    ? [
        `AI sedang membayangkan jawaban untuk ${quoted}...`,
        `Memahami maksud dan konteks ${quoted}...`,
        `Merangkai penjelasan yang tepat untuk ${quoted}...`,
        `Menyiapkan poin penting seputar ${quoted}...`,
        `Menyempurnakan jawaban untuk ${quoted}...`
      ]
    : [
        'AI sedang membayangkan jawaban terbaik...',
        'Sedang memahami pertanyaanmu...',
        'Merangkai jawaban yang ringkas dan jelas...',
        'Menyiapkan respons untukmu...'
      ];
  return list[stepIdx % list.length];
};
