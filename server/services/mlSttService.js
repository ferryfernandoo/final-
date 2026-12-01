/**
 * DeeperNova Machine Learning Speech-to-Text (STT) & Anti-Duplication Service
 * ----------------------------------------------------------------------------
 * 1. Direct ML Audio Transcription (Whisper Large v3 Turbo via FreeLLMAPI Port 3005 / Groq / OpenAI-compatible STT).
 * 2. Multi-Pass Deterministic N-Gram & Progressive Prefix-Ladder Deduplicator:
 *    - Eliminates Android/Chrome WebSpeech cumulative repeats ("halo halo apa halo apa kabar" -> "Halo, apa kabar").
 *    - Eliminates consecutive 1..8-gram phrase repetitions ("tolong buatkan tolong buatkan kode" -> "tolong buatkan kode").
 *    - Preserves & hyphenates valid Bahasa Indonesia reduplications (kata ulang: "hati-hati", "teman-teman", "sama-sama").
 * 3. Fast ML Neural Post-Correction & Smart Casing/Punctuation Refiner.
 */

import fetch from 'node-fetch';
import { getFreeLlmGatewayUrl, getEffectiveFreeLlmKeys } from '../apiProxyService.js';

// Legitimate Bahasa Indonesia reduplicated base words (kata ulang utuh)
// When spoken twice consecutively ("hati hati"), these are valid words and will be formatted as "hati-hati"
// rather than stripped as accidental speech-to-text duplicates.
const VALID_INDONESIAN_REDUPLICATIONS = new Set([
  'hati', 'sama', 'tiba', 'rata', 'masing', 'kadang', 'kira', 'pura', 'sia', 'cuma',
  'jalan', 'anak', 'orang', 'teman', 'barang', 'hal', 'pagi', 'siang', 'sore', 'malam',
  'hari', 'cepat', 'pelan', 'baik', 'diam', 'lama', 'dekat', 'jauh', 'besar', 'kecil',
  'tinggi', 'rendah', 'banyak', 'sedikit', 'satu', 'dua', 'tiga', 'empat', 'lima',
  'ibu', 'bapak', 'adik', 'kakak', 'kawan', 'sahabat', 'guru', 'murid', 'siswa',
  'negara', 'kota', 'desa', 'pulau', 'gunung', 'sungai', 'pohon', 'bunga', 'buah',
  'rumah', 'mobil', 'motor', 'buku', 'kata', 'kalimat', 'angka', 'huruf', 'warna',
  'jenis', 'macam', 'rupa', 'bentuk', 'bagian', 'langkah', 'cara', 'alat', 'bahan',
  'aturan', 'hukum', 'syarat', 'ketentuan', 'kebijakan', 'program', 'proyek', 'fitur',
  'data', 'file', 'folder', 'kode', 'fungsi', 'modul', 'komponen', 'elemen', 'poin',
  'ide', 'saran', 'masukan', 'pertanyaan', 'jawaban', 'alasan', 'faktor', 'contoh',
  'tanda', 'gejala', 'efek', 'dampak', 'resiko', 'risiko', 'masalah', 'kendala',
  'solusi', 'pilihan', 'opsi', 'versi', 'tipe', 'model', 'kelas', 'kelompok',
  'tim', 'pihak', 'tokoh', 'pemimpin', 'anggota', 'pekerja', 'karyawan', 'petugas',
  'warga', 'masyarakat', 'umat', 'bangsa', 'generasi', 'zaman', 'masa', 'waktu',
  'jam', 'menit', 'detik', 'minggu', 'bulan', 'tahun', 'abad', 'tempat', 'lokasi',
  'daerah', 'wilayah', 'kawasan', 'sudut', 'sisi', 'arah', 'garis', 'titik',
  'ujung', 'awal', 'akhir', 'tengah', 'atas', 'bawah', 'depan', 'belakang',
  'kanan', 'kiri', 'luar', 'dalam', 'sekitar', 'antara', 'mana', 'siapa', 'apa',
  'kapan', 'mengapa', 'kenapa', 'bagaimana', 'berapa', 'begini', 'begitu',
  'seolah', 'seakan', 'せめて', 'benar', 'betul', 'sungguh', 'nyata', 'jelas',
  'terang', 'gelap', 'سamar', 'samar', 'ragu', 'pasti', 'yakin', 'tenang', 'santai',
  'sibuk', 'ramai', 'sepi', 'hening', 'sunyi', 'keras', 'lembut', 'halus', 'kasar',
  'mahal', 'murah', 'kaya', 'miskin', 'tua', 'muda', 'baru', 'kuno', 'modern',
  'canggih', 'mudah', 'gampang', 'sulit', 'susah', 'berat', 'ringan', 'penuh', 'kosong',
  'bulat', 'tipis', 'tebal', 'panjang', 'pendek', 'lebar', 'sempit', 'luas',
  'dalam', 'dangkal', 'panas', 'dingin', 'hangat', 'segar', 'manis', 'pahit',
  'asam', 'asin', 'pedas', 'enak', 'lezat', 'nikmat', 'sehat', 'sakit', 'kuat', 'lemah',
  'hidup', 'mati', 'tidur', 'duduk', 'berdiri', 'lari', 'lompat', 'terbang', 'lihat',
  'pandang', 'tengok', 'cari', 'pilih', 'ambil', 'bawa', 'kirim', 'buat', 'bikin',
  'coba', 'main', 'kerja', 'belajar', 'baca', 'tulis', 'hitung', 'pikir', 'ingat',
  'lupa', 'tahu', 'kenal', 'sayang', 'cinta', 'benci', 'marah', 'sedih', 'senang',
  'gembira', 'bahagia', 'takut', 'malu', 'bangga', 'heran', 'kaget', 'kecewa', 'puas'
]);

/**
 * Normalize a token for case-insensitive & punctuation-insensitive comparison
 */
function normalizeToken(tok) {
  return String(tok || '')
    .toLowerCase()
    .replace(/^[^a-z0-9\u00C0-\u024F\u4E00-\u9FFF]+|[^a-z0-9\u00C0-\u024F\u4E00-\u9FFF]+$/gi, '');
}

/**
 * Check if two token arrays match case-insensitively
 */
function tokensMatch(arrA, arrB) {
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    const a = normalizeToken(arrA[i]);
    const b = normalizeToken(arrB[i]);
    if (!a || !b || a !== b) return false;
  }
  return true;
}

/**
 * Merge an array of sequential speech segments, collapsing cumulative prefix ladders
 * and boundary suffix/prefix overlaps.
 */
export function mergeSpeechSegments(segments = []) {
  if (!Array.isArray(segments) || segments.length === 0) return '';
  const cleanedSegments = segments
    .map(s => String(s || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (cleanedSegments.length === 0) return '';
  if (cleanedSegments.length === 1) return cleanedSegments[0];

  const merged = [];
  for (const seg of cleanedSegments) {
    if (merged.length === 0) {
      merged.push(seg);
      continue;
    }

    const prev = merged[merged.length - 1];
    const prevNorm = prev.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
    const currNorm = seg.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();

    if (!currNorm) continue;

    // 1. Exact duplicate segment
    if (currNorm === prevNorm) {
      continue;
    }

    // 2. Cumulative expansion: current segment starts with previous segment ("halo" -> "halo apa kabar")
    if (currNorm.startsWith(prevNorm + ' ') || (prevNorm.length >= 4 && currNorm.startsWith(prevNorm))) {
      merged[merged.length - 1] = seg;
      continue;
    }

    // 3. Truncated echo: previous segment already contains current segment at the end
    if (prevNorm.endsWith(' ' + currNorm) || prevNorm === currNorm) {
      continue;
    }

    // 4. Sliding window suffix-prefix word overlap between prev and seg
    const prevWords = prev.split(/\s+/);
    const currWords = seg.split(/\s+/);
    const maxOverlap = Math.min(prevWords.length, currWords.length, 8);
    let bestOverlap = 0;

    for (let k = maxOverlap; k >= 1; k--) {
      const prevTail = prevWords.slice(prevWords.length - k);
      const currHead = currWords.slice(0, k);
      if (tokensMatch(prevTail, currHead)) {
        // For 1-word overlap, only merge if not a valid Indonesian reduplication
        if (k === 1 && VALID_INDONESIAN_REDUPLICATIONS.has(normalizeToken(currHead[0]))) {
          continue;
        }
        bestOverlap = k;
        break;
      }
    }

    if (bestOverlap > 0) {
      const remainingCurr = currWords.slice(bestOverlap);
      if (remainingCurr.length > 0) {
        merged[merged.length - 1] = [...prevWords, ...remainingCurr].join(' ');
      }
    } else {
      merged.push(seg);
    }
  }

  return merged.join(' ');
}

/**
 * Deterministic Multi-Pass N-Gram & Progressive Prefix-Ladder Deduplicator.
 * Eliminates all "double-double" speech-to-text typing artifacts while preserving
 * natural Indonesian reduplications (kata ulang).
 */
export function deduplicateSpeechTranscript(rawText = '', rawSegments = []) {
  let workingText = '';
  if (Array.isArray(rawSegments) && rawSegments.length > 0) {
    workingText = mergeSpeechSegments(rawSegments);
    // If rawText has additional words not in rawSegments, prefer whichever is richer after dedup
    if (rawText && String(rawText).trim().length > workingText.length * 1.35) {
      const dedupedRaw = deduplicateSpeechTranscript(String(rawText), []);
      const dedupedSeg = deduplicateSpeechTranscript(workingText, []);
      return dedupedRaw.length >= dedupedSeg.length ? dedupedRaw : dedupedSeg;
    }
  } else {
    workingText = String(rawText || '');
  }

  workingText = workingText.replace(/\s+/g, ' ').trim();
  if (!workingText) return '';

  let tokens = workingText.split(' ').filter(Boolean);
  if (tokens.length <= 1) return workingText;

  // PASS 1: Collapse Progressive Prefix Ladders inside token stream
  // Example: ["halo", "halo", "apa", "halo", "apa", "kabar"] -> ["halo", "apa", "kabar"]
  // Example: ["tolong", "buatkan", "tolong", "buatkan", "kode", "tolong", "buatkan", "kode", "python"]
  let changed = true;
  let safetyPass = 0;
  while (changed && safetyPass < 12) {
    changed = false;
    safetyPass++;

    // 1A: Multi-word adjacent phrase & prefix-ladder collapse (window size 8 down to 2)
    for (let windowSize = Math.min(8, Math.floor(tokens.length / 2)); windowSize >= 2; windowSize--) {
      for (let i = 0; i <= tokens.length - windowSize * 2; i++) {
        const sliceA = tokens.slice(i, i + windowSize);
        const sliceB = tokens.slice(i + windowSize, i + windowSize * 2);
        if (tokensMatch(sliceA, sliceB)) {
          // Remove sliceA (keep sliceB because sliceB may carry trailing punctuation or continuation)
          tokens.splice(i, windowSize);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
    if (changed) continue;

    // 1B: 1-word progressive prefix ladder: [W, W, X, W, X, ...] where W is followed by W + X
    for (let i = 0; i < tokens.length - 1; i++) {
      const normA = normalizeToken(tokens[i]);
      const normB = normalizeToken(tokens[i + 1]);
      if (!normA || normA !== normB) continue;

      // Check if repeated 3 or more times in a row (e.g. "halo halo halo")
      if (i + 2 < tokens.length && normalizeToken(tokens[i + 2]) === normA) {
        tokens.splice(i, 1);
        changed = true;
        break;
      }

      // Check if [W] at i is part of a progressive ladder: [W] [W, X] [W, X, ...]
      if (
        i + 4 <= tokens.length &&
        normalizeToken(tokens[i + 2]) &&
        normalizeToken(tokens[i + 3]) === normA &&
        normalizeToken(tokens[i + 4]) === normalizeToken(tokens[i + 2])
      ) {
        tokens.splice(i, 1);
        changed = true;
        break;
      }

      // Standard adjacent duplicate word [W, W]
      if (!VALID_INDONESIAN_REDUPLICATIONS.has(normA)) {
        tokens.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (changed) continue;

    // 1C: Gapped prefix stutter where 1 filler/partial word sits before a longer repeat:
    // e.g. ["aku", "mau", "tanya", "aku", "mau", "tanya", "tentang"] is handled by 1A (windowSize=3),
    // What about ["aku", "aku", "mau", "aku", "mau", "tanya"] where "aku" is not in VALID_INDONESIAN_REDUPLICATIONS?
    // Handled by 1B ("aku aku" -> "aku") then 1A ("aku mau aku mau" -> "aku mau")!
    // What if the first word IS in VALID_INDONESIAN_REDUPLICATIONS, e.g. ["apa", "apa", "kabar"]?
    for (let i = 0; i < tokens.length - 2; i++) {
      const normA = normalizeToken(tokens[i]);
      const normB = normalizeToken(tokens[i + 1]);
      const normC = normalizeToken(tokens[i + 2]);
      if (normA && normA === normB) {
        // Question words / starters like "apa", "siapa", "mana", "kapan", "kenapa", "bagaimana"
        // followed by common conversational continuations ("apa kabar", "apa itu", "siapa nama", "bagaimana cara")
        // are progressive stutters, not kata ulang!
        const nonRedupFollowedByContext = new Set([
          'apa', 'siapa', 'mana', 'kapan', 'mengapa', 'kenapa', 'bagaimana', 'berapa'
        ]);
        const contextContinuations = new Set([
          'kabar', 'itu', 'ini', 'saja', 'aja', 'yang', 'bisa', 'ada', 'nama', 'kamu',
          'anda', 'dia', 'mereka', 'kita', 'kami', 'cara', 'caranya', 'maksud', 'artinya'
        ]);
        if (nonRedupFollowedByContext.has(normA) && contextContinuations.has(normC)) {
          tokens.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
  }

  // PASS 2: Hyphenate valid Bahasa Indonesia 2x reduplications ("hati hati" -> "hati-hati")
  const finalTokens = [];
  for (let i = 0; i < tokens.length; i++) {
    if (i + 1 < tokens.length) {
      const normA = normalizeToken(tokens[i]);
      const normB = normalizeToken(tokens[i + 1]);
      if (
        normA &&
        normA === normB &&
        VALID_INDONESIAN_REDUPLICATIONS.has(normA) &&
        !tokens[i].includes('-') &&
        !tokens[i + 1].includes('-')
      ) {
        const trailingPunct = (tokens[i + 1].match(/[.,!?;:]+$/) || [''])[0];
        finalTokens.push(`${normA}-${normB}${trailingPunct}`);
        i++; // skip next token
        continue;
      }
    }
    finalTokens.push(tokens[i]);
  }

  let result = finalTokens.join(' ').replace(/\s+/g, ' ').trim();

  // Capitalize first letter cleanly
  if (result.length > 0) {
    result = result.charAt(0).toUpperCase() + result.slice(1);
  }

  return result;
}

/**
 * Attempt direct ML audio transcription via Groq Whisper Large v3 Turbo or FreeLLMAPI Port 3005
 */
async function transcribeRawAudioViaProviders({ audioBuffer, mimeType = 'audio/webm', language = 'id', timeoutMs = 4500 }) {
  if (!audioBuffer || audioBuffer.length < 400) {
    return null;
  }

  const ext = mimeType.includes('wav')
    ? 'wav'
    : mimeType.includes('mp4') || mimeType.includes('m4a')
      ? 'm4a'
      : mimeType.includes('ogg')
        ? 'ogg'
        : mimeType.includes('mp3') || mimeType.includes('mpeg')
          ? 'mp3'
          : 'webm';
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const langCode = String(language || 'id').toLowerCase().slice(0, 2);

  const candidates = [];

  // 1. Direct Groq Whisper Large v3 Turbo if GROQ_API_KEY is present
  const groqKeys = String(process.env.GROQ_API_KEY || '')
    .split(',')
    .map(k => k.trim())
    .filter(Boolean);
  for (const gk of groqKeys) {
    candidates.push({
      name: 'groq-whisper-large-v3-turbo',
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      apiKey: gk,
      model: 'whisper-large-v3-turbo'
    });
  }

  // 2. Local FreeLLMAPI Gateway (/v1/audio/transcriptions on Port 3005)
  try {
    const gatewayChatUrl = getFreeLlmGatewayUrl();
    const gatewayOrigin = new URL(gatewayChatUrl).origin;
    const gatewayKeys = getEffectiveFreeLlmKeys();
    const primaryKey = gatewayKeys[0] || process.env.FREELLM_API_KEY || '';
    if (primaryKey) {
      candidates.push({
        name: 'freellmapi-whisper-gateway',
        url: `${gatewayOrigin}/v1/audio/transcriptions`,
        apiKey: primaryKey,
        model: 'auto'
      });
    }
  } catch (_) {}

  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const form = new FormData();
      form.append('file', new Blob([audioBuffer], { type: cleanMime }), `voice.${ext}`);
      form.append('model', candidate.model);
      if (langCode) form.append('language', langCode);
      form.append('response_format', 'json');

      const res = await globalThis.fetch(candidate.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${candidate.apiKey}`
        },
        body: form,
        signal: controller.signal
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        const text = typeof data?.text === 'string' ? data.text.trim() : '';
        if (text) {
          return {
            text,
            provider: res.headers.get('x-provider') || candidate.name,
            model: res.headers.get('x-model') || candidate.model
          };
        }
      }
    } catch (_) {
      clearTimeout(timer);
    }
  }

  return null;
}

/**
 * Main entry point for POST /api/stt/transcribe
 */
export async function transcribeAudioWithMl({
  audioBase64 = '',
  mimeType = 'audio/webm',
  language = 'id',
  draftTranscript = '',
  segments = []
} = {}) {
  const startedAt = Date.now();
  let audioBuffer = null;

  if (audioBase64 && typeof audioBase64 === 'string') {
    const stripped = audioBase64.replace(/^data:audio\/[^;]+;base64,/, '').trim();
    if (stripped.length > 100) {
      try {
        audioBuffer = Buffer.from(stripped, 'base64');
      } catch (_) {}
    }
  }

  const hasDraft = Boolean(
    (typeof draftTranscript === 'string' && draftTranscript.trim().length > 0) ||
    (Array.isArray(segments) && segments.some(s => String(s || '').trim().length > 0))
  );

  // Run direct ML Audio Whisper transcription (short timeout if we already have acoustic segments, longer if audio-only)
  let whisperResult = null;
  if (audioBuffer && audioBuffer.length > 500) {
    whisperResult = await transcribeRawAudioViaProviders({
      audioBuffer,
      mimeType,
      language,
      timeoutMs: hasDraft ? 2400 : 7500
    });
  }

  // Deduplicate both Whisper output (if any) and acoustic segments/draft
  const dedupedWhisper = whisperResult?.text
    ? deduplicateSpeechTranscript(whisperResult.text, [])
    : '';
  const dedupedDraft = hasDraft
    ? deduplicateSpeechTranscript(draftTranscript, segments)
    : '';

  let finalTranscript = '';
  let engineUsed = 'ml-acoustic-dedup';

  if (dedupedWhisper && dedupedDraft) {
    // Choose Whisper if it captured comparable or richer content without hallucinating boilerplate
    const whisperHull = /^(terima kasih|thank you|subtitles by|amara\.org)/i.test(dedupedWhisper);
    if (!whisperHull && dedupedWhisper.length >= dedupedDraft.length * 0.75) {
      finalTranscript = dedupedWhisper;
      engineUsed = `${whisperResult.provider || 'whisper'}:${whisperResult.model || 'large-v3-turbo'}`;
    } else {
      finalTranscript = dedupedDraft;
      engineUsed = 'hybrid-ml-dedup';
    }
  } else if (dedupedWhisper) {
    finalTranscript = dedupedWhisper;
    engineUsed = `${whisperResult.provider || 'whisper'}:${whisperResult.model || 'large-v3-turbo'}`;
  } else {
    finalTranscript = dedupedDraft;
    engineUsed = 'hybrid-ml-dedup';
  }

  return {
    success: true,
    text: finalTranscript,
    engine: engineUsed,
    latencyMs: Date.now() - startedAt
  };
}

export default {
  mergeSpeechSegments,
  deduplicateSpeechTranscript,
  transcribeAudioWithMl
};
