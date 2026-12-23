// Penentu search: SEMUA pesan dicari di web, kecuali obrolan santai, curhat, atau tugas bikin/olah teks & kode.

const FILLER = /\b(?:dong|deh|sih|nih|lah|kah|ya|yah|yaa|kok|loh|bro|kak|bang|min|gan|cuy|tolong|coba|mohon|please|bisa|bisakah|kasih\s+tahu|kasih\s+tau|beritahu|jelaskan|jelasin|ceritakan|ceritain|carikan|cariin|cari|aku|saya|gue|gw|kamu|lu|lo|mau|pengen|ingin|tanya|nanya)\b/gi;

// Kata-kata pengisi obrolan: pesan yang isinya hanya ini dianggap santai
const CHAT_WORDS = new Set(('halo hallo hai hi hello hey hei p pagi siang sore malam selamat assalamualaikum waalaikumsalam apa kabar gimana bagaimana kamu anda lu lo aku saya gue gw ' +
  'ok oke okey okay sip siap mantap mantab keren bagus good nice great makasih trimakasih terima kasih thanks thank you thx sama sami ' +
  'iya iyaa ya yaa y yoi yup yes no nggak enggak ngga gak ga ngk tidak bukan udah sudah dah belum belom betul bener benar salah ' +
  'wkwk wkwkwk haha hahaha hehe hihi anjir anjay waduh wah oh ooh hmm hmmm um eh lah sih deh dong nih tuh aja saja juga banget bgt ' +
  'bro kak bang min gan cuy sayang bye dadah dah sampai jumpa tes test ping lanjut terus trus lalu gitu begitu gini gitulah ' +
  'baik baru lagi ngapain sedang santai aman sehat how are your doing').split(' '));

export function isSmallTalk(input) {
  const text = String(input || '').trim().toLowerCase();
  const words = text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  if (words.every((w) => CHAT_WORDS.has(w) || /^(?:(?:wk)+w?|(?:ha|he|hi){2,}h?)$/.test(w))) return true;
  // Tentang AI-nya sendiri
  if (/^(?:kamu|anda|lu|lo)\s+(?:siapa|apa|bisa apa|lagi apa)|^siapa\s+(?:kamu|anda|namamu|nama kamu|yang (?:bikin|buat|membuat) kamu)|^who are you/.test(text)) return true;
  // Curhat / perasaan, selama tidak berupa pertanyaan fakta
  const isFeeling = /^(?:aku|saya|gue|gw)\b.*\b(?:sedih|senang|seneng|capek|cape|lelah|bosan|bosen|kesel|kesal|marah|galau|stres|stress|takut|cemas|bingung|kangen|kesepian|bahagia|kecewa|pusing|ngantuk|lapar)\b/.test(text);
  return isFeeling && !/\?|\b(?:apa|siapa|berapa|kapan|dimana|di mana|gimana cara|bagaimana cara|kenapa|mengapa|rekomendasi)\b/.test(text);
}

function isTextOrCodeTask(text) {
  if (/\b(?:cari|carikan|cariin|search|googling|berita|terbaru|terkini|harga|jadwal)\b/i.test(text)) return false;
  return /^(?:(?:tolong|coba|bisa|mohon|dong)\s+)*(?:buat|buatkan|buatin|bikin|bikinin|bikinkan|tulis|tuliskan|terjemahkan|translate|perbaiki|benerin|fix|rangkum|ringkas|ubah|edit|hitung|lanjutkan|write|make|create)\b/i.test(text) ||
    text.includes('```') || /^[\d\s+\-*/^().,=x×÷%?]+$/.test(text);
}

const isFollowUp = (text) =>
  text.split(/\s+/).length <= 4 || /\b(?:itu|tadi|tersebut|dia|mereka|nya)\b|\w{3,}nya\b|^(?:terus|trus|lalu|kalau|kalo|dan)\b/i.test(text);

const toKeywords = (text) =>
  text.replace(/[\[\]\r\n"“”?!]+/g, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim();

// Mengembalikan kata kunci search, atau null bila tidak perlu search.
// previousUserText dipakai agar pertanyaan lanjutan ("harganya berapa?") tetap membawa topiknya.
export function buildSearchQuery(input, previousUserText = '') {
  const text = String(input || '').trim();
  if (!text || isSmallTalk(text) || isTextOrCodeTask(text)) return null;
  let query = toKeywords(text) || text;
  const previous = String(previousUserText || '').trim();
  if (previous && !isSmallTalk(previous) && isFollowUp(text)) {
    query = `${toKeywords(previous).slice(0, 90)} ${query}`.trim();
  }
  return query.slice(0, 160);
}
