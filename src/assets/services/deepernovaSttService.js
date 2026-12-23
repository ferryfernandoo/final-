/**
 * DeeperNova Machine Learning Speech-to-Text (STT) & Anti-Double-Typing Client Service
 * ------------------------------------------------------------------------------------
 * - Records audio + segment-locked acoustic utterances in memory (NEVER mutating the input textarea during recording).
 * - Eliminates Android/Chrome WebSpeech cumulative prefix ladders ("halo halo apa halo apa kabar" -> "Halo apa kabar").
 * - Eliminates consecutive 1..8-gram phrase repetitions while preserving valid Bahasa Indonesia kata ulang ("hati-hati").
 * - Sends recorded audio + segments to POST /api/stt/transcribe for ML Whisper & Neural Deduplication.
 */

import { API_BASE_URL } from '../apiConfig.js';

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
  'seolah', 'seakan', 'benar', 'betul', 'sungguh', 'nyata', 'jelas',
  'terang', 'gelap', 'samar', 'ragu', 'pasti', 'yakin', 'tenang', 'santai',
  'sibuk', 'ramai', 'sepi', 'hening', 'sunyi', 'keras', 'lembut', 'halus', 'kasar',
  'mahal', 'murah', 'kaya', 'miskin', 'tua', 'muda', 'baru', 'kuno', 'modern',
  'canggih', 'mudah', 'gampang', 'sulit', 'susah', 'berat', 'ringan', 'penuh', 'kosong',
  'bulat', 'tipis', 'tebal', 'panjang', 'pendek', 'lebar', 'sempit', 'luas',
  'dangkal', 'panas', 'dingin', 'hangat', 'segar', 'manis', 'pahit',
  'asam', 'asin', 'pedas', 'enak', 'lezat', 'nikmat', 'sehat', 'sakit', 'kuat', 'lemah',
  'hidup', 'mati', 'tidur', 'duduk', 'berdiri', 'lari', 'lompat', 'terbang', 'lihat',
  'pandang', 'tengok', 'cari', 'pilih', 'ambil', 'bawa', 'kirim', 'buat', 'bikin',
  'coba', 'main', 'kerja', 'belajar', 'baca', 'tulis', 'hitung', 'pikir', 'ingat',
  'lupa', 'tahu', 'kenal', 'sayang', 'cinta', 'benci', 'marah', 'sedih', 'senang',
  'gembira', 'bahagia', 'takut', 'malu', 'bangga', 'heran', 'kaget', 'kecewa', 'puas'
]);

function normalizeToken(tok) {
  return String(tok || '')
    .toLowerCase()
    .replace(/^[^a-z0-9\u00C0-\u024F\u4E00-\u9FFF]+|[^a-z0-9\u00C0-\u024F\u4E00-\u9FFF]+$/gi, '');
}

function tokensMatch(arrA, arrB) {
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    const a = normalizeToken(arrA[i]);
    const b = normalizeToken(arrB[i]);
    if (!a || !b || a !== b) return false;
  }
  return true;
}

export function mergeSpeechSegments(segments = []) {
  if (!Array.isArray(segments) || segments.length === 0) return '';
  const cleanedSegments = segments
    .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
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
    if (currNorm === prevNorm) continue;

    if (currNorm.startsWith(prevNorm + ' ') || (prevNorm.length >= 4 && currNorm.startsWith(prevNorm))) {
      merged[merged.length - 1] = seg;
      continue;
    }

    if (prevNorm.endsWith(' ' + currNorm) || prevNorm === currNorm) {
      continue;
    }

    const prevWords = prev.split(/\s+/);
    const currWords = seg.split(/\s+/);
    const maxOverlap = Math.min(prevWords.length, currWords.length, 8);
    let bestOverlap = 0;

    for (let k = maxOverlap; k >= 1; k--) {
      const prevTail = prevWords.slice(prevWords.length - k);
      const currHead = currWords.slice(0, k);
      if (tokensMatch(prevTail, currHead)) {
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

export function deduplicateSpeechTranscript(rawText = '', rawSegments = []) {
  let workingText = '';
  if (Array.isArray(rawSegments) && rawSegments.length > 0) {
    workingText = mergeSpeechSegments(rawSegments);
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

  const tokens = workingText.split(' ').filter(Boolean);
  if (tokens.length <= 1) return workingText;

  let changed = true;
  let safetyPass = 0;
  while (changed && safetyPass < 12) {
    changed = false;
    safetyPass++;

    for (let windowSize = Math.min(8, Math.floor(tokens.length / 2)); windowSize >= 2; windowSize--) {
      for (let i = 0; i <= tokens.length - windowSize * 2; i++) {
        const sliceA = tokens.slice(i, i + windowSize);
        const sliceB = tokens.slice(i + windowSize, i + windowSize * 2);
        if (tokensMatch(sliceA, sliceB)) {
          tokens.splice(i, windowSize);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
    if (changed) continue;

    for (let i = 0; i < tokens.length - 1; i++) {
      const normA = normalizeToken(tokens[i]);
      const normB = normalizeToken(tokens[i + 1]);
      if (!normA || normA !== normB) continue;

      if (i + 2 < tokens.length && normalizeToken(tokens[i + 2]) === normA) {
        tokens.splice(i, 1);
        changed = true;
        break;
      }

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

      if (!VALID_INDONESIAN_REDUPLICATIONS.has(normA)) {
        tokens.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (changed) continue;

    for (let i = 0; i < tokens.length - 2; i++) {
      const normA = normalizeToken(tokens[i]);
      const normB = normalizeToken(tokens[i + 1]);
      const normC = normalizeToken(tokens[i + 2]);
      if (normA && normA === normB) {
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
        i++;
        continue;
      }
    }
    finalTokens.push(tokens[i]);
  }

  let result = finalTokens.join(' ').replace(/\s+/g, ' ').trim();
  if (result.length > 0) {
    result = result.charAt(0).toUpperCase() + result.slice(1);
  }
  return result;
}

function blobToBase64(blob) {
  return new Promise((resolve) => {
    if (!blob || !(blob instanceof Blob) || blob.size === 0) {
      resolve('');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const base64 = res.includes(',') ? res.split(',')[1] : res;
      resolve(base64 || '');
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

export async function transcribeRecordedVoice({
  audioBlob = null,
  mimeType = 'audio/webm',
  language = 'id',
  draftTranscript = '',
  segments = []
} = {}) {
  const localClean = deduplicateSpeechTranscript(draftTranscript, segments);
  let audioBase64 = '';
  if (audioBlob && audioBlob.size > 400 && audioBlob.size <= 12 * 1024 * 1024) {
    audioBase64 = await blobToBase64(audioBlob);
  }

  const controller = new AbortController();
  const timeoutMs = localClean ? 3500 : 8500;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `${API_BASE_URL || ''}/api/stt/transcribe`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64,
        mimeType,
        language,
        draftTranscript: localClean || draftTranscript,
        segments
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.text === 'string' && data.text.trim()) {
        return {
          text: deduplicateSpeechTranscript(data.text.trim(), []),
          engine: data.engine || 'ml-stt'
        };
      }
    }
  } catch (_) {
    clearTimeout(timer);
  }

  return {
    text: localClean,
    engine: 'client-ml-dedup'
  };
}
