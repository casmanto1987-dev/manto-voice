// Fungsi server Manto Voice. API key dibaca dari Environment Variable, tidak pernah dikirim ke browser.
const VOICES = new Set(["Achernar","Achird","Algenib","Algieba","Alnilam","Aoede","Autonoe","Callirrhoe","Charon","Despina","Enceladus","Erinome","Fenrir","Gacrux","Iapetus","Kore","Laomedeia","Leda","Orus","Pulcherrima","Puck","Rasalgethi","Sadachbia","Sadaltager","Schedar","Sulafat","Umbriel","Vindemiatrix","Zephyr","Zubenelgenubi"]);
const MAX_CHARS = 1500;      // batas teks per permintaan
const MAX_PER_MIN = 6;       // batas permintaan per IP per menit (best-effort)
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < 60000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_PER_MIN;
}

function buildBody(model, text, voice, style) {
  if (model.includes("3.8")) {
    const part = { text };
    if (style) part.speech_metadata = { style };
    return {
      contents: [{ role: "user", parts: [part] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { voice } } }
    };
  }
  return {
    contents: [{ parts: [{ text: style ? `Say in a ${style} tone: ${text}` : text }] }],
    generationConfig: { responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
  };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Gunakan metode POST." });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY belum diatur di server." });

  const need = process.env.ACCESS_CODE;
  if (need && req.headers["x-access-code"] !== need)
    return res.status(401).json({ error: "Kode akses salah atau belum diisi.", needCode: true });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ error: "Terlalu banyak permintaan. Tunggu semenit lalu coba lagi." });

  const b = req.body || {};
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const voice = String(b.voice || "Kore");
  const style = typeof b.style === "string" ? b.style.trim().slice(0, 100) : "";
  if (!text) return res.status(400).json({ error: "Teks kosong." });
  if (text.length > MAX_CHARS) return res.status(400).json({ error: `Teks terlalu panjang (maksimal ${MAX_CHARS} karakter).` });
  if (!VOICES.has(voice)) return res.status(400).json({ error: "Nama suara tidak dikenal." });

  const model = process.env.TTS_MODEL || "gemini-3.8-flash-tts";
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(buildBody(model, text, voice, style))
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (data.error && data.error.message) || "Gagal menghubungi Google.";
      return res.status(r.status === 429 ? 429 : 502).json({ error: msg });
    }
    const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const p = parts.find(x => x.inlineData || x.inline_data);
    if (!p) return res.status(502).json({ error: "Google tidak mengirim audio. Coba persingkat teks." });
    const inl = p.inlineData || p.inline_data;
    return res.status(200).json({ audio: inl.data, mimeType: inl.mimeType || inl.mime_type || "" });
  } catch (e) {
    return res.status(502).json({ error: "Server tidak bisa menjangkau Google. Coba lagi nanti." });
  }
};
