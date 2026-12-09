
/* =========================================
   CAM AI V17
   OpenAI + Vikipedi + Sohbet Yönetimi
========================================= */

const $ = s => document.querySelector(s);

/* ---------- Kayıt sistemi ---------- */

const store = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },

  set: (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  }
};

let OPENAI_KEY = store.get("camai.openaiKey", "");
let chats = store.get("camai.chats", []);
let currentId = null;

const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const save = () => store.set("camai.chats", chats);

const esc = t => String(t).replace(/[&<>"']/g, c => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
}[c]));

const current = () => chats.find(c => c.id === currentId);

const fmt = t =>
  esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

/* ---------- API anahtarı ---------- */

function askForKey() {
  $("#aiKey").value = OPENAI_KEY;

  if (!$("#dlg").open) {
    $("#dlg").showModal();
  }
}

$("#save").onclick = () => {
  const key = $("#aiKey").value.trim();

  if (!key) {
    alert("Lütfen OpenAI API anahtarını gir.");
    return;
  }

  OPENAI_KEY = key;
  store.set("camai.openaiKey", key);

  $("#dlg").close();
};

$("#closeDlg").onclick = () => {
  $("#dlg").close();
};

/* ---------- Sohbet yönetimi ---------- */

function newChat() {
  const c = {
    id: uid(),
    title: "Yeni sohbet",
    msgs: []
  };

  chats.unshift(c);
  currentId = c.id;

  save();
  render();

  $("#input").focus();
}

function deleteChat(id) {
  if (!confirm("Bu sohbet silinsin mi?")) return;

  chats = chats.filter(c => c.id !== id);

  if (currentId === id) {
    currentId = chats[0]?.id ?? null;
  }

  save();
  render();
}

/* ---------- Sohbet listesi ---------- */

function renderList() {
  const q = $("#search").value.trim().toLocaleLowerCase("tr");
  const ul = $("#list");

  ul.innerHTML = "";

  const found = chats.filter(c =>
    !q ||
    c.title.toLocaleLowerCase("tr").includes(q) ||
    c.msgs.some(m =>
      (m.text || "").toLocaleLowerCase("tr").includes(q)
    )
  );

  if (!found.length) {
    ul.innerHTML = `<li class="empty">${
      q ? "Eşleşen sohbet yok" : "Henüz sohbet yok"
    }</li>`;
  }

  found.forEach(c => {
    const li = document.createElement("li");

    if (c.id === currentId) {
      li.className = "on";
    }

    const span = document.createElement("span");
    span.textContent = c.title;

    const button = document.createElement("button");
    button.textContent = "✕";
    button.title = "Sohbeti sil";

    li.append(span, button);

    li.onclick = () => {
      currentId = c.id;
      render();
      $("#side").classList.remove("open");
    };

    button.onclick = e => {
      e.stopPropagation();
      deleteChat(c.id);
    };

    ul.appendChild(li);
  });
}

/* ---------- Mesajları göster ---------- */

function renderMsgs() {
  const c = current();
  const box = $("#msgs");

  $("#title").textContent = c ? c.title : "Cam AI V17";
  $("#delCur").style.visibility = c ? "visible" : "hidden";

  if (!c || !c.msgs.length) {
    box.innerHTML = `
      <div class="hello">
        <b>Merhaba! Ben Cam AI V17.</b>
        <br>
        Benimle sohbet edebilir, sorular sorabilir
        ve bilgi araştırabilirsin.
      </div>
    `;
    return;
  }

  box.innerHTML = "";

  c.msgs.forEach(m => {
    const d = document.createElement("div");

    d.className = "msg " + m.role;

    if (m.html) {
      d.innerHTML = m.html;
    } else {
      d.textContent = m.text;
    }

    box.appendChild(d);
  });

  box.scrollTop = box.scrollHeight;
}

function render() {
  renderList();
  renderMsgs();
}

/* ---------- Vikipedi araması ---------- */

async function wikiSearch(q) {
  const url =
    "https://tr.wikipedia.org/w/api.php?action=query" +
    "&generator=search&gsrlimit=4" +
    "&prop=extracts|info&exintro=1&explaintext=1" +
    "&exchars=1500&exlimit=max&inprop=url" +
    "&format=json&origin=*&gsrsearch=" +
    encodeURIComponent(q);

  const r = await fetch(url);

  if (!r.ok) {
    throw new Error("Vikipedi bağlantı hatası: " + r.status);
  }

  const d = await r.json();

  const pages = Object.values(d.query?.pages || {})
    .sort((a, b) => a.index - b.index);

  return pages
    .map(p => ({
      title: p.title,
      link: p.fullurl,
      text: (p.extract || "").replace(/\s+/g, " ").trim()
    }))
    .filter(p => p.text.length > 40);
}

/* ---------- OpenAI ---------- */

class KeyError extends Error {}

async function callAI(messages) {
  if (!OPENAI_KEY) {
    throw new KeyError("OpenAI API anahtarını girmen gerekiyor.");
  }

  const response = await fetch("/api/chat", {
    method: "POST",

    headers: {
      "Content-Type": "application/json"
    },

    body: JSON.stringify({
      apiKey: OPENAI_KEY,
      messages
    })
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("Sunucudan geçerli cevap alınamadı.");
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new KeyError("API anahtarı geçersiz. Yeni anahtar gir.");
    }

    throw new Error(
      data.error || "OpenAI bağlantı hatası."
    );
  }

  if (!data.answer) {
    throw new Error("OpenAI boş cevap verdi.");
  }

  return data.answer;
}

/* ---------- Mesajı anlama ---------- */

const IMG_HINT =
  /(resim|resm|fotoğraf|fotograf|foto\b|görsel|gorsel|logo|çizim|illüstrasyon|poster|duvar kağıdı)/i;

const IMG_ACT =
  /(oluştur|olustur|yap\b|yapar|yapsana|üret|çiz|hazırla|istiyorum|ver\b|göster|bul\b|olsun|at\b|getir)/i;

const wantsImage = q => IMG_HINT.test(q) && IMG_ACT.test(q);

const forceSearch = q =>
  /araştır|arastir|araştir|arastır/i.test(q);

const WHO_MADE =
  /(seni|sizi).{0,20}(kim|kimin).{0,20}(yaptı|yapmış|geliştir|oluştur|kodla|tasarla|üret|yazdı)|kim(in)? tarafından.{0,20}(yapıl|geliştiril|oluşturul|tasarlan)|(yaratıcın|geliştiricin|yapımcın|yapımcınız|sahibin) kim|hangi şirket.{0,20}(yaptı|geliştir)|(kim yaptı|kim geliştirdi) seni|kim yaptı|kim geliştirdi/i;

const isWhoMade = q =>
  WHO_MADE.test(q) && q.length < 80;

const SMALLTALK =
  /^(merhaba|selam|slm|hey|naber|nasılsın|nbr|günaydın|iyi akşamlar|iyi geceler|teşekkür|sağ ol|sağol|eyvallah|tamam|ok|peki|evet|hayır|görüşürüz|hoşça)/i;

function topicOf(q) {
  const t = q
    .replace(/araşt\S*|arast\S*/gi, " ")
    .replace(/(^|\s)(lütfen|bana|bunu|şunu|kelimesini|kelimesi|hakkında|konusunu|konusu|için|bir|şu|bu)(?=\s|$)/gi, " ")
    .replace(/[?!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return t || q;
}

/* ---------- Araştırma kararı ---------- */

async function decideSearch(q, history) {
  if (forceSearch(q)) {
    return {
      search: true,
      query: topicOf(q)
    };
  }

  if (SMALLTALK.test(q) && q.length < 40) {
    return { search: false };
  }

  if (q.length < 6) {
    return { search: false };
  }

  try {
    const out = await callAI([
      {
        role: "system",
        content:
          "Kullanıcının son mesajını incele. " +
          "Kişi, yer, tarih, bilim, hayvan ve olay gibi gerçek dünya bilgileri isteyen sorularda Vikipedi araması gerekir. " +
          "Selamlaşma, sohbet, görüş, tavsiye, matematik, kod ve yaratıcı yazıda gerekmez. " +
          'Sadece şu JSON biçiminde cevap ver: {"search":true,"query":"arama konusu"} veya {"search":false,"query":""}. ' +
          "Arama konusu en fazla 4 kelime olsun."
      },
      ...history.slice(-4),
      {
        role: "user",
        content: q
      }
    ]);

    const match = out.match(/\{[\s\S]*\}/);

    if (!match) {
      return {
        search: false
      };
    }

    const j = JSON.parse(match[0]);

    return {
      search: !!j.search,
      query: (j.query || "").trim() || topicOf(q)
    };

  } catch (e) {
    if (e instanceof KeyError) throw e;

    return {
      search: /\?|^(kim|ne|nedir|nerede|nasıl|kaç|hangi|neden|niçin)\b/i.test(q),
      query: topicOf(q)
    };
  }
}

/* ---------- Cam AI kuralları ---------- */

const NO_IMAGE =
  "Şu anda doğrudan resim oluşturamıyorum. Ancak sorularını cevaplayabilir ve konuları araştırabilirim.";

const BASE_RULES =
  "Sen Cam AI V17 adlı bir yapay zeka asistanısın. " +
  "Türkçe, doğal, samimi ve anlaşılır cevap ver. " +
  "Kullanıcı selam verirse selam ver ve nasıl yardımcı olabileceğini sor. " +
  "Önceki konuşmaları dikkate al. " +
  "Sorulmayan gereksiz bilgileri ekleme. " +
  "Resim oluşturamadığın halde oluşturduğunu söyleme. " +
  "Kod istendiğinde kodu açık ve düzenli ver. " +
  "Bilmiyorsan bilmediğini söyle. " +
  "Sadece kullanıcıya yönelik cevap üret.";

/* ---------- Soru cevap ---------- */

async function ask(q) {
  let c = current();

  if (!c) {
    newChat();
    c = current();
  }

  if (c.title === "Yeni sohbet") {
    c.title = q.slice(0, 40);
  }

  const history = c.msgs
    .filter(m =>
      !m.pending &&
      !m.text.startsWith("Hata:")
    )
    .slice(-8)
    .map(m => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.text
    }));

  c.msgs.push({
    role: "user",
    text: q
  });

  if (isWhoMade(q)) {
    c.msgs.push({
      role: "ai",
      text: "Ben Cam AI V17'yim. Beni bu projeyi geliştiren kişi hazırladı."
    });

    save();
    render();
    return;
  }

  if (wantsImage(q)) {
    c.msgs.push({
      role: "ai",
      text: NO_IMAGE
    });

    save();
    render();
    return;
  }

  if (!OPENAI_KEY) {
    c.msgs.push({
      role: "ai",
      text: "Devam etmek için OpenAI API anahtarını girmen gerekiyor."
    });

    save();
    render();
    askForKey();
    return;
  }

  const bot = {
    role: "ai",
    text: "Düşünüyorum…",
    pending: true
  };

  c.msgs.push(bot);

  save();
  render();

  const progress = t => {
    bot.text = t;
    renderMsgs();
  };

  try {
    let sources = [];
    let searched = false;

    const decision = $("#web").checked
      ? await decideSearch(q, history)
      : { search: false };

    if (decision.search) {
      searched = true;

      progress(`Vikipedi'de "${decision.query}" aranıyor…`);

      try {
        sources = await wikiSearch(decision.query);
      } catch (e) {
        console.warn("Vikipedi hatası:", e);
      }
    }

    const ctx = sources
      .map((s, i) =>
        `[${i + 1}] ${s.title}: ${s.text}`
      )
      .join("\n\n");

    let system = BASE_RULES;

    if (ctx) {
      system +=
        "\n\nAşağıda Vikipedi kaynakları var. " +
        "Soruyla ilgili bilgileri kullan. " +
        "Kullandığın bilgilerin sonuna [1], [2] gibi kaynak numarası ekle.\n\n" +
        "Vikipedi kaynakları:\n" + ctx;

    } else if (searched) {
      system +=
        "\nVikipedi'de uygun sonuç bulunamadı. " +
        "Kendi bilgilerinle cevap ver.";
    }

    progress("Cevap yazılıyor…");

    const answer = await callAI([
      {
        role: "system",
        content: system
      },
      ...history,
      {
        role: "user",
        content: q
      }
    ]);

    let finalAnswer = answer;

    if (/text-to-image|"prompt"\s*:/i.test(finalAnswer)) {
      finalAnswer = NO_IMAGE;
    }

    const used = [
      ...new Set(
        [...finalAnswer.matchAll(/\[(\d+)\]/g)]
          .map(m => Number(m[1]))
      )
    ]
      .filter(n => n >= 1 && n <= sources.length)
      .sort((a, b) => a - b);

    bot.text = finalAnswer;

    bot.html =
      fmt(finalAnswer) +
      (used.length
        ? "<h3>Kaynaklar (Vikipedi)</h3>" +
          used.map(n =>
            `<div class="src">
              [${n}]
              <a href="${esc(sources[n - 1].link)}"
                 target="_blank"
                 rel="noopener noreferrer">
                ${esc(sources[n - 1].title)}
              </a>
            </div>`
          ).join("")
        : "");

  } catch (e) {
    bot.text = "Hata: " + e.message;
    delete bot.html;

    if (e instanceof KeyError) {
      askForKey();
    }
  }

  delete bot.pending;

  save();
  render();
}

/* ---------- Olaylar ---------- */

$("#form").onsubmit = e => {
  e.preventDefault();

  const q = $("#input").value.trim();

  if (q) {
    $("#input").value = "";
    ask(q);
  }
};

$("#newChat").onclick = newChat;

$("#delCur").onclick = () => {
  if (currentId) {
    deleteChat(currentId);
  }
};

$("#search").oninput = renderList;

$("#menu").onclick = () => {
  $("#side").classList.toggle("open");
};

$("#settingsBtn").onclick = askForKey;

/* ---------- Başlangıç ---------- */

currentId = chats[0]?.id ?? null;

render();

document.title = "Cam AI V17";

if (!OPENAI_KEY) {
  askForKey();
  }
