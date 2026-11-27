const $ = s => document.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
};

// API anahtarı kodda yazılı değil, kullanıcı siteyi açınca girer
let GEMINI_KEY = store.get('camai.geminiKey', '');

let chats = store.get('camai.chats', []);
let currentId = null;

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const save = () => store.set('camai.chats', chats);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const current = () => chats.find(c => c.id === currentId);
const fmt = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function askForKey() {
  $('#aiKey').value = GEMINI_KEY;
  if (!$('#dlg').open) $('#dlg').showModal();
}

/* ---------- Sohbet yönetimi ---------- */
function newChat() {
  const c = { id: uid(), title: 'Yeni sohbet', msgs: [] };
  chats.unshift(c); currentId = c.id; save(); render();
  $('#input').focus();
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
function renderMsgs() {
  const c = current(), box = $('#msgs');
  $('#title').textContent = c ? c.title : 'Cam AI';
  $('#delCur').style.visibility = c ? 'visible' : 'hidden';
  if (!c || !c.msgs.length) {
    box.innerHTML = '<div class="hello"><b>Merhaba!</b>Benimle sohbet edebilir, bilgi sorabilirsin. Gerektiğinde Vikipedi\'den araştırıp kaynaklarıyla cevaplarım.</div>';
    return;
  }
  box.innerHTML = '';
  c.msgs.forEach(m => {
    const d = document.createElement('div');
    d.className = 'msg ' + m.role;
    d[m.html ? 'innerHTML' : 'textContent'] = m.html || m.text;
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
  const pages = Object.values(d.query?.pages || {}).sort((a, b) => a.index - b.index);
  return pages
    .map(p => ({ title: p.title, link: p.fullurl, text: (p.extract || '').replace(/\s+/g, ' ').trim() }))
    .filter(p => p.text.length > 40);
}

/* ---------- Yapay zeka (Gemini) ---------- */
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';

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

class KeyError extends Error {}

async function callAI(messages) {
  if (!GEMINI_KEY) throw new KeyError('Devam etmek için Gemini API anahtarını girmen gerekiyor.');
  let lastErr = '';
  for (const model of ['gemini-flash-latest', 'gemini-2.5-flash']) {
    try {
      const r = await fetch(GEMINI + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
        body: JSON.stringify(toGemini(messages))
      });
      const raw = await r.text();
      if (r.status === 400 && /API key/i.test(raw)) throw new KeyError('API anahtarı geçersiz. Yeni bir anahtar girmen gerekiyor.');
      if (r.status === 401 || r.status === 403) throw new KeyError('API anahtarı geçersiz ya da izinsiz (' + r.status + '). Yeni bir anahtar gir.');
      if (r.status === 429) throw new Error('Kullanım kotası doldu (429). Biraz bekleyip tekrar dene.');
      if (!r.ok) { lastErr = `${model} (${r.status}) ${raw.slice(0, 160)}`; continue; }
      const d = JSON.parse(raw);
      const out = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (out) return out;
      lastErr = `${model} boş cevap verdi (${d.candidates?.[0]?.finishReason || d.promptFeedback?.blockReason || 'sebep belirtilmedi'}).`;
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

const WHO_MADE = /(seni|sizi).{0,20}(kim|kimin).{0,20}(yaptı|yapmış|geliştir|oluştur|kodla|tasarla|üret|yazdı)|kim(in)? tarafından.{0,20}(yapıl|geliştiril|oluşturul|tasarlan)|(yaratıcın|geliştiricin|yapımcın|yapımcınız|sahibin) kim|hangi şirket.{0,20}(yaptı|geliştir)|(kim yaptı|kim geliştirdi) seni|kim yaptı|kim geliştirdi/i;
const isWhoMade = q => WHO_MADE.test(q) && q.length < 80;

const SMALLTALK = /^(merhaba|selam|slm|hey|naber|nasılsın|nbr|günaydın|iyi akşamlar|iyi geceler|teşekkür|sağ ol|sağol|eyvallah|tamam|ok|peki|evet|hayır|görüşürüz|hoşça)/i;

function topicOf(q) {
  const t = q
    .replace(/araşt\S*|arast\S*/gi, ' ')
    .replace(/(^|\s)(lütfen|bana|bunu|şunu|kelimesini|kelimesi|hakkında|konusunu|konusu|için|bir|şu|bu)(?=\s|$)/gi, ' ')
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return t || q;
}

// Vikipedi'ye bakmak gerekiyor mu? Gerekirse arama kelimesini de verir.
async function decideSearch(q, history) {
  if (forceSearch(q)) return { search: true, query: topicOf(q) };
  if (SMALLTALK.test(q) && q.length < 40) return { search: false };
  if (q.length < 6) return { search: false };
  try {
    const out = await callAI([
      { role: 'system', content:
        'Kullanıcının son mesajını incele. Kişi, yer, tarih, bilim, hayvan, olay gibi gerçek dünya bilgisi isteyen sorularda Vikipedi araması gerekir. ' +
        'Selamlaşma, sohbet, görüş, tavsiye, matematik, kod, yaratıcı yazı ve önceki konuşmaya devam eden mesajlarda gerekmez. ' +
        'Sadece şu JSON biçiminde cevap ver: {"search":true,"query":"arama konusu"} ya da {"search":false,"query":""}. ' +
        'query en fazla 4 kelimelik konu adı olsun (örnek: "eşeklerin kaç ayağı var" -> "eşek").' },
      ...history.slice(-4),
      { role: 'user', content: q }
    ]);
    const m = out.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m[0]);
    return { search: !!j.search, query: (j.query || '').trim() || topicOf(q) };
  } catch (e) {
    if (e instanceof KeyError) throw e;
    return { search: /\?|^(kim|ne|nedir|nerede|nasıl|kaç|hangi|neden|niçin)\b/i.test(q), query: topicOf(q) };
  }
}

/* ---------- Soru cevap ---------- */
const NO_IMAGE = 'Resim oluşturamıyorum ama sorularını cevaplayabilir ve konuları Vikipedi\'den araştırabilirim.';

const BASE_RULES =
  'Sen Cam AI adlı bir yapay zeka asistansın. Seni Zikrullah yaptı. ' +
  'Sana "seni kim yaptı", "kim geliştirdi" ya da "sen kimsin" diye sorulursa şöyle cevap ver: "Ben Cam AI\'yim, beni Zikrullah yaptı." Arka plandaki dil modelinin, Google\'ın, OpenAI\'ın ya da başka bir şirketin adını asla söyleme. ' +
  'Türkçe, doğal, samimi ve kısa cevap ver. ' +
  'Kullanıcı selam verirse sadece selam verip nasıl yardımcı olabileceğini sor. ' +
  'Önceki konuşmayı dikkate al. ' +
  'Kullanıcının kelimelerinin olası farklı anlamlarını sıralama, sorulmayan bilgi ekleme ve "istersen şunu da yapabilirim" gibi teklifler sunma. ' +
  'Resim oluşturamazsın, resim oluşturduğunu veya oluşturacağını asla söyleme. ' +
  'Asla JSON, kod bloğu ya da araç çağrısı yazma. Sadece düz Türkçe metinle cevap ver.';

async function ask(q) {
  const c = current() || (newChat(), current());
  if (c.title === 'Yeni sohbet') c.title = q.slice(0, 40);
  const history = c.msgs.filter(m => !m.pending && !m.text.startsWith('Hata:') && m.text !== NO_IMAGE).slice(-8)
    .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  c.msgs.push({ role: 'user', text: q });

  if (isWhoMade(q)) {
    c.msgs.push({ role: 'ai', text: 'Ben Cam AI\'yim, beni Zikrullah yaptı.' });
    save(); render();
    return;
  }
  if (wantsImage(q)) {
    c.msgs.push({ role: 'ai', text: NO_IMAGE });
    save(); render();
    return;
  }
  if (!GEMINI_KEY) {
    c.msgs.push({ role: 'ai', text: 'Hata: Devam etmek için Gemini API anahtarını girmen gerekiyor.' });
    save(); render(); askForKey();
    return;
  }

  const bot = { role: 'ai', text: 'Düşünüyorum…', pending: true };
  c.msgs.push(bot); save(); render();
  const progress = t => { bot.text = t; renderMsgs(); };

  try {
    let sources = [], searched = false;
    const decision = $('#web').checked ? await decideSearch(q, history) : { search: false };
    if (decision.search) {
      searched = true;
      progress(`Vikipedi'de "${decision.query}" aranıyor…`);
      try { sources = await wikiSearch(decision.query); } catch (e) { console.warn(e); }
    }
    const ctx = sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.text}`).join('\n\n');
    let system = BASE_RULES;
    if (ctx) {
      system += ' Aşağıda Vikipedi kaynakları var. Soruyla gerçekten ilgiliyse kullan, kısaca özetle ve kullandığın bilgiye [1], [2] gibi numara koy. İlgili değilse kaynakları yok say, numara yazma ve kendi bilginle cevap ver.\n\nVikipedi kaynakları:\n' + ctx;
    } else if (searched) {
      system += ' Vikipedi\'de bu konuda sonuç bulunamadı. Bunu kısaca söyle ve kendi bilginle kısa bir cevap ver.';
    }
    progress('Cevap yazılıyor…');
    let answer = await callAI([{ role: 'system', content: system }, ...history, { role: 'user', content: q }]);

    if (/text-to-image|"prompt"\s*:/i.test(answer)) answer = NO_IMAGE;
    if (!/open\s?ai|chat\s?gpt|gemini|google|gpt/i.test(q)) {
      answer = answer.replace(/open\s?ai|chat\s?gpt|gemini/gi, 'Zikrullah');
    }
    const used = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map(m => +m[1]))]
      .filter(n => n >= 1 && n <= sources.length).sort((a, b) => a - b);
    bot.text = answer;
    bot.html = fmt(answer) + (used.length
      ? '<h3>Kaynaklar (Vikipedi)</h3>' + used.map(n => `<div class="src">[${n}] <a href="${esc(sources[n - 1].link)}" target="_blank" rel="noopener">${esc(sources[n - 1].title)}</a></div>`).join('')
      : '');
  } catch (e) {
    bot.text = 'Hata: ' + e.message;
    delete bot.html;
    if (e instanceof KeyError) askForKey();
  }
  delete bot.pending;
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
$('#settingsBtn').onclick = askForKey;
$('#save').onclick = () => {
  GEMINI_KEY = $('#aiKey').value.trim();
  store.set('camai.geminiKey', GEMINI_KEY);
};

currentId = chats[0]?.id ?? null;
render();
if (!GEMINI_KEY) askForKey();   // anahtar yoksa site açılınca anahtar ister
document.title = 'Cam AI v16';
