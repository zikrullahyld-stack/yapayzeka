const $ = s => document.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
};

let KEY = store.get('camai.key', '');
let chats = store.get('camai.v17.chats', []);
let currentId = null, busy = false;

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const save = () => store.set('camai.v17.chats', chats);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const current = () => chats.find(c => c.id === currentId);
class KeyError extends Error {}

/* ---------- API anahtarı penceresi ---------- */
function showGate(msg = '') {
  $('#gate').hidden = false;
  $('#gateErr').textContent = msg;
  $('#gateKey').value = '';
  $('#gateCancel').hidden = !KEY;
  setTimeout(() => $('#gateKey').focus(), 50);
}
async function verifyKey(k) {
  let r;
  try { r = await fetch(GEMINI + '?pageSize=1', { headers: { 'x-goog-api-key': k } }); }
  catch { throw new Error('Bağlantı kurulamadı. İnternetini kontrol et.'); }
  if (r.ok) return;
  if ([400, 401, 403].includes(r.status)) throw new Error('Bu anahtar geçersiz görünüyor. Kopyalarken eksik kalmadığından emin ol.');
  throw new Error('Anahtar doğrulanamadı (' + r.status + '). Biraz sonra tekrar dene.');
}
$('#gateForm').onsubmit = async e => {
  e.preventDefault();
  const k = $('#gateKey').value.trim();
  if (!k) { $('#gateErr').textContent = 'Lütfen anahtarı yapıştır.'; return; }
  $('#gateBtn').disabled = true; $('#gateBtn').textContent = 'Doğrulanıyor…';
  try {
    await verifyKey(k);
    KEY = k; store.set('camai.key', k);
    $('#gate').hidden = true; render(); $('#input').focus();
  } catch (err) { $('#gateErr').textContent = err.message; }
  $('#gateBtn').disabled = false; $('#gateBtn').textContent = 'Başla';
};
$('#gateCancel').onclick = () => { $('#gate').hidden = true; };
$('#keyBtn').onclick = () => showGate();

/* ---------- Sohbet yönetimi ---------- */
function newChat() {
  const c = { id: uid(), title: 'Yeni sohbet', msgs: [] };
  chats.unshift(c); currentId = c.id; save(); render();
  $('#side').classList.remove('open'); $('#input').focus();
}
function deleteChat(id) {
  if (!confirm('Bu sohbet silinsin mi?')) return;
  chats = chats.filter(c => c.id !== id);
  if (currentId === id) currentId = chats[0]?.id ?? null;
  save(); render();
}

/* ---------- Arayüz ---------- */
function renderList() {
  const q = $('#search').value.trim().toLocaleLowerCase('tr');
  const found = chats.filter(c => !q || c.title.toLocaleLowerCase('tr').includes(q) ||
    c.msgs.some(m => m.text.toLocaleLowerCase('tr').includes(q)));
  const ul = $('#list'); ul.innerHTML = '';
  if (!found.length) ul.innerHTML = `<li class="empty">${q ? 'Eşleşen sohbet yok' : 'Henüz sohbet yok'}</li>`;
  found.forEach(c => {
    const li = document.createElement('li');
    if (c.id === currentId) li.className = 'on';
    li.innerHTML = `<span>${esc(c.title)}</span><button aria-label="Sil" title="Sil">✕</button>`;
    li.onclick = () => { currentId = c.id; render(); $('#side').classList.remove('open'); };
    li.querySelector('button').onclick = e => { e.stopPropagation(); deleteChat(c.id); };
    ul.appendChild(li);
  });
}
const SAMPLES = ['Türkiye’nin başkenti neresi?', 'Fotosentez nedir?', 'Bana kısa bir şiir yaz', 'Seni kim yaptı?'];
function renderMsgs() {
  const c = current(), box = $('#msgs');
  $('#title').textContent = c ? c.title : 'Cam AI';
  $('#delCur').style.visibility = c ? 'visible' : 'hidden';
  if (!c || !c.msgs.length) {
    box.innerHTML = '<div class="hello"><b>Merhaba! 👋</b>Benimle sohbet edebilir, bilgi sorabilirsin. Gerektiğinde Vikipedi’den araştırıp kaynaklarıyla cevaplarım.' +
      '<div class="chips">' + SAMPLES.map(s => `<button type="button" data-q="${esc(s)}">${esc(s)}</button>`).join('') + '</div></div>';
    box.querySelectorAll('.chips button').forEach(b => b.onclick = () => ask(b.dataset.q));
    return;
  }
  box.innerHTML = '';
  c.msgs.forEach(m => {
    const d = document.createElement('div');
    d.className = 'msg ' + m.role;
    if (m.pending) d.innerHTML = '<span class="dots"><i></i><i></i><i></i></span> ' + esc(m.text);
    else if (m.html) d.innerHTML = m.html; else d.textContent = m.text;
    if (m.role === 'ai' && !m.pending && !m.text.startsWith('Hata:')) {
      const b = document.createElement('button');
      b.className = 'copy'; b.type = 'button'; b.textContent = 'Kopyala';
      b.onclick = () => { navigator.clipboard?.writeText(m.text); b.textContent = 'Kopyalandı ✓'; };
      d.appendChild(b);
    }
    box.appendChild(d);
  });
  box.scrollTop = box.scrollHeight;
}
function render() { renderList(); renderMsgs(); }

/* ---------- Vikipedi ---------- */
async function wikiSearch(q) {
  const url = 'https://tr.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=4' +
    '&prop=extracts|info&exintro=1&explaintext=1&exchars=1500&exlimit=max&inprop=url' +
    '&format=json&origin=*&gsrsearch=' + encodeURIComponent(q);
  const r = await fetch(url);
  if (!r.ok) throw new Error('Vikipedi isteği başarısız oldu (' + r.status + ').');
  const d = await r.json();
  return Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index)
    .map(p => ({ title: p.title, link: p.fullurl, text: (p.extract || '').replace(/\s+/g, ' ').trim() }))
    .filter(p => p.text.length > 40);
}

/* ---------- Yapay zeka (Gemini) ---------- */
function toGemini(messages) {
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  const contents = [];
  for (const m of messages.filter(m => m.role !== 'system')) {
    const role = m.role === 'user' ? 'user' : 'model';
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n' + m.content;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  while (contents.length && contents[0].role !== 'user') contents.shift();
  return { systemInstruction: sys ? { parts: [{ text: sys }] } : undefined, contents };
}
async function callAI(messages) {
  if (!KEY) throw new KeyError('Devam etmek için API anahtarını girmen gerekiyor.');
  let lastErr = '';
  for (const model of ['gemini-flash-latest', 'gemini-2.5-flash']) {
    try {
      const r = await fetch(`${GEMINI}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
        body: JSON.stringify(toGemini(messages))
      });
      const raw = await r.text();
      if ([401, 403].includes(r.status) || (r.status === 400 && /API key/i.test(raw))) throw new KeyError('API anahtarın reddedildi. Yeni bir anahtar gir.');
      if (r.status === 429) throw new Error('Kullanım kotası doldu (429). Biraz bekleyip tekrar dene.');
      if (!r.ok) { lastErr = `${model} (${r.status}) ${raw.slice(0, 160)}`; continue; }
      const d = JSON.parse(raw);
      const out = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (out) return out;
      lastErr = `${model} boş cevap verdi.`;
    } catch (e) {
      if (e instanceof KeyError || /kota/i.test(e.message)) throw e;
      lastErr = e.message;
    }
  }
  throw new Error('Yapay zeka cevap veremedi. ' + lastErr);
}

/* ---------- Mesajı anlama ---------- */
const IMG_HINT = /(resim|resm|fotoğraf|fotograf|foto\b|görsel|gorsel|logo|çizim|illüstrasyon|poster|duvar kağıdı)/i;
const IMG_ACT = /(oluştur|olustur|yap\b|yapar|yapsana|üret|çiz|hazırla|istiyorum|ver\b|göster|bul\b|olsun|at\b|getir)/i;
const wantsImage = q => IMG_HINT.test(q) && IMG_ACT.test(q);
const forceSearch = q => /araştır|arastir|araştir|arastır/i.test(q);
const WHO_MADE = /(seni|sizi).{0,20}(kim|kimin).{0,20}(yaptı|yapmış|geliştir|oluştur|kodla|tasarla|üret|yazdı)|kim(in)? tarafından.{0,20}(yapıl|geliştiril|oluşturul|tasarlan)|(yaratıcın|geliştiricin|yapımcın|yapımcınız|sahibin) kim|hangi şirket.{0,20}(yaptı|geliştir)|kim yaptı|kim geliştirdi/i;
const isWhoMade = q => WHO_MADE.test(q) && q.length < 80;
const SMALLTALK = /^(merhaba|selam|slm|hey|naber|nasılsın|nbr|günaydın|iyi akşamlar|iyi geceler|teşekkür|sağ ol|sağol|eyvallah|tamam|ok|peki|evet|hayır|görüşürüz|hoşça)/i;

function topicOf(q) {
  const t = q.replace(/araşt\S*|arast\S*/gi, ' ')
    .replace(/(^|\s)(lütfen|bana|bunu|şunu|kelimesini|kelimesi|hakkında|konusunu|konusu|için|bir|şu|bu)(?=\s|$)/gi, ' ')
    .replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  return t || q;
}
// Vikipedi’ye bakmak gerekiyor mu? Gerekirse arama konusunu da verir.
async function decideSearch(q, history) {
  if (forceSearch(q)) return { search: true, query: topicOf(q) };
  if ((SMALLTALK.test(q) && q.length < 40) || q.length < 6) return { search: false };
  try {
    const out = await callAI([
      { role: 'system', content:
        'Kullanıcının son mesajını incele. Kişi, yer, tarih, bilim, hayvan, olay gibi gerçek dünya bilgisi isteyen sorularda Vikipedi araması gerekir. ' +
        'Selamlaşma, sohbet, görüş, tavsiye, matematik, kod, yaratıcı yazı ve önceki konuşmaya devam eden mesajlarda gerekmez. ' +
        'Sadece şu JSON biçiminde cevap ver: {"search":true,"query":"konu"} ya da {"search":false,"query":""}. ' +
        'query en fazla 4 kelimelik konu adı olsun (örnek: "eşeklerin kaç ayağı var" -> "eşek").' },
      ...history.slice(-4), { role: 'user', content: q }
    ]);
    const j = JSON.parse(out.match(/\{[\s\S]*\}/)[0]);
    return { search: !!j.search, query: (j.query || '').trim() || topicOf(q) };
  } catch (e) {
    if (e instanceof KeyError) throw e;
    return { search: /\?|^(kim|ne|nedir|nerede|nasıl|kaç|hangi|neden|niçin)\b/i.test(q), query: topicOf(q) };
  }
}

/* ---------- Soru cevap ---------- */
const NO_IMAGE = 'Resim oluşturamıyorum ama sorularını cevaplayabilir ve konuları Vikipedi’den araştırabilirim.';
const RULES =
  'Sen Cam AI adlı bir yapay zeka asistansın. Seni Zikrullah yaptı. ' +
  'Sana “seni kim yaptı”, “kim geliştirdi” ya da “sen kimsin” diye sorulursa şöyle cevap ver: “Ben Cam AI’yim, beni Zikrullah yaptı.” Arka plandaki dil modelinin, Google’ın, OpenAI’ın ya da başka bir şirketin adını asla söyleme. ' +
  'Türkçe, doğal, samimi ve kısa cevap ver. Selam verilirse sadece selamlaşıp nasıl yardımcı olabileceğini sor. ' +
  'Önceki konuşmayı dikkate al. Sorulmayan bilgi ekleme, kelimelerin olası farklı anlamlarını sıralama ve “istersen şunu da yapabilirim” gibi teklifler sunma. ' +
  'Resim oluşturamazsın, oluşturduğunu söyleme. Asla JSON, kod bloğu ya da araç çağrısı yazma, düz Türkçe metinle cevap ver.';

async function ask(q) {
  if (busy) return;
  const c = current() || (newChat(), current());
  if (c.title === 'Yeni sohbet') c.title = q.slice(0, 40);
  const history = c.msgs.filter(m => !m.pending && !m.text.startsWith('Hata:') && m.text !== NO_IMAGE).slice(-8)
    .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  c.msgs.push({ role: 'user', text: q });

  if (isWhoMade(q)) { c.msgs.push({ role: 'ai', text: 'Ben Cam AI’yim, beni Zikrullah yaptı.' }); save(); render(); return; }
  if (wantsImage(q)) { c.msgs.push({ role: 'ai', text: NO_IMAGE }); save(); render(); return; }
  if (!KEY) { save(); render(); showGate('Devam etmek için API anahtarını girmelisin.'); return; }

  const bot = { role: 'ai', text: 'Düşünüyorum…', pending: true };
  c.msgs.push(bot); busy = true; $('#send').disabled = true; save(); render();
  const progress = t => { bot.text = t; renderMsgs(); };

  try {
    let sources = [], searched = false;
    const dec = $('#web').checked ? await decideSearch(q, history) : { search: false };
    if (dec.search) {
      searched = true;
      progress(`Vikipedi’de “${dec.query}” aranıyor…`);
      try { sources = await wikiSearch(dec.query); } catch (e) { console.warn(e); }
    }
    const ctx = sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.text}`).join('\n\n');
    let system = RULES;
    if (ctx) system += ' Aşağıda Vikipedi kaynakları var. Soruyla gerçekten ilgiliyse kullan, kısaca özetle ve kullandığın bilgiye [1], [2] gibi numara koy. İlgili değilse kaynakları yok say, numara yazma ve kendi bilginle cevap ver.\n\nVikipedi kaynakları:\n' + ctx;
    else if (searched) system += ' Vikipedi’de sonuç bulunamadı. Bunu kısaca söyle ve kendi bilginle kısa cevap ver.';
    progress('Cevap yazılıyor…');
    let answer = await callAI([{ role: 'system', content: system }, ...history, { role: 'user', content: q }]);

    if (/text-to-image|"prompt"\s*:/i.test(answer)) answer = NO_IMAGE;
    if (!/open\s?ai|chat\s?gpt|gemini|google|gpt/i.test(q)) answer = answer.replace(/open\s?ai|chat\s?gpt|gemini/gi, 'Zikrullah');
    const used = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map(m => +m[1]))]
      .filter(n => n >= 1 && n <= sources.length).sort((a, b) => a - b);
    bot.text = answer;
    bot.html = fmt(answer) + (used.length
      ? '<h3>Kaynaklar (Vikipedi)</h3>' + used.map(n => `<div class="src">[${n}] <a href="${esc(sources[n - 1].link)}" target="_blank" rel="noopener">${esc(sources[n - 1].title)}</a></div>`).join('')
      : '');
  } catch (e) {
    bot.text = 'Hata: ' + e.message; delete bot.html;
    if (e instanceof KeyError) showGate(e.message);
  }
  delete bot.pending; busy = false; $('#send').disabled = false;
  save(); render();
}

/* ---------- Olaylar ---------- */
$('#form').onsubmit = e => {
  e.preventDefault();
  const q = $('#input').value.trim();
  if (q) { $('#input').value = ''; ask(q); }
};
$('#newChat').onclick = newChat;
$('#delCur').onclick = () => currentId && deleteChat(currentId);
$('#search').oninput = renderList;
$('#menu').onclick = () => $('#side').classList.toggle('open');

currentId = chats[0]?.id ?? null;
render();
if (!KEY) showGate();   // site açılır açılmaz anahtar ister
document.title = 'Cam AI v17';
