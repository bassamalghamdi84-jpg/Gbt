
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Clapperboard, Download, Film, MonitorUp, Pause, Play, Radio, Square, Upload, Video, Volume2, X } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";

type SourceMode = "camera" | "screen" | "url";
const fmt = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;

export default function Studio() {
  const directorVideo = useRef<HTMLVideoElement>(null);
  const clipVideo = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const clipRecorderRef = useRef<MediaRecorder | null>(null);
  const clipChunks = useRef<Blob[]>([]);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const signalCursorRef = useRef(0);
  const [clientId] = useState(() => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `studio-${Date.now()}`));
  const [tab, setTab] = useState<"director" | "clips">("director");
  const [sourceMode, setSourceMode] = useState<SourceMode>("camera");
  const [externalUrl, setExternalUrl] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordedUrl, setRecordedUrl] = useState("");
  const [logoText, setLogoText] = useState("ALMOGHANI LIVE");
  const [headline, setHeadline] = useState("البث المباشر من استوديو المغاني");
  const [showTicker, setShowTicker] = useState(true);
  const [clipFile, setClipFile] = useState<File | null>(null);
  const [clipUrl, setClipUrl] = useState("");
  const [clipDuration, setClipDuration] = useState(0);
  const [clipStart, setClipStart] = useState(0);
  const [clipEnd, setClipEnd] = useState(0);
  const [clipBusy, setClipBusy] = useState(false);
  const [clipResult, setClipResult] = useState("");
  const [clipAspect, setClipAspect] = useState("9:16");

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => { if (clipUrl) return () => URL.revokeObjectURL(clipUrl); }, [clipUrl]);
  useEffect(() => { if (recordedUrl) return () => URL.revokeObjectURL(recordedUrl); }, [recordedUrl]);
  useEffect(() => { if (clipResult) return () => URL.revokeObjectURL(clipResult); }, [clipResult]);

  const startSource = async () => {
    try {
      let media: MediaStream;
      if (sourceMode === "camera") {
        media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: true });
      } else if (sourceMode === "screen") {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error("DISPLAY_UNAVAILABLE");
        media = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      } else {
        if (!externalUrl.trim()) return toast.error("أدخل رابط ملف فيديو مباشر أولاً");
        if (!directorVideo.current) return;
        directorVideo.current.srcObject = null;
        directorVideo.current.src = externalUrl.trim();
        await directorVideo.current.play();
        const capture = (directorVideo.current as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream;
        if (!capture) throw new Error("CAPTURE_UNAVAILABLE");
        media = capture.call(directorVideo.current);
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = media;
      setStream(media);
      if (sourceMode !== "url" && directorVideo.current) {
        directorVideo.current.srcObject = media;
        await directorVideo.current.play();
      }
      media.getVideoTracks()[0]?.addEventListener("ended", stopSource, { once: true });
      toast.success(sourceMode === "camera" ? "تم تشغيل الكاميرا والميكروفون" : sourceMode === "screen" ? "بدأت مشاركة الشاشة" : "تم تشغيل مصدر الفيديو الخارجي");
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      toast.error(name === "NotAllowedError" ? "لم يتم منح إذن الوصول للمصدر" : "تعذر تشغيل المصدر. تحقق من دعم المتصفح والأذونات.");
    }
  };

  function stopSource() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStream(null);
    if (directorVideo.current) { directorVideo.current.pause(); directorVideo.current.srcObject = null; directorVideo.current.removeAttribute("src"); }
    peersRef.current.forEach((peer) => peer.close());
    peersRef.current.clear();
    setIsRecording(false);
  }

  useEffect(() => {
    if (!stream) return;
    let stopped = false;
    const sendStatus = async (active: boolean) => {
      await fetch("/api/broadcast/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: "main", clientId, active, sourceLabel: "استوديو المغاني" }) }).catch(() => undefined);
    };
    const waitIce = (peer: RTCPeerConnection) => new Promise<void>((resolve) => {
      if (peer.iceGatheringState === "complete") return resolve();
      const listener = () => { if (peer.iceGatheringState === "complete") { peer.removeEventListener("icegatheringstatechange", listener); resolve(); } };
      peer.addEventListener("icegatheringstatechange", listener);
      window.setTimeout(resolve, 5000);
    });
    const postSignal = (to: string | undefined, type: string, payload: unknown) => fetch("/api/broadcast/signals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: "main", from: clientId, to, type, payload }) }).catch(() => undefined);
    const createPeer = async (viewerId: string) => {
      const current = streamRef.current;
      if (!current) return;
      peersRef.current.get(viewerId)?.close();
      const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      peersRef.current.set(viewerId, peer);
      current.getTracks().forEach((track) => peer.addTrack(track, current));
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await waitIce(peer);
      await postSignal(viewerId, "offer", peer.localDescription);
    };
    const poll = async () => {
      try {
        const response = await fetch(`/api/broadcast/signals?room=main&clientId=${clientId}&cursor=${signalCursorRef.current}`, { cache: "no-store" });
        const data = await response.json() as { signals?: Array<{ id: number; from: string; type: string; payload: RTCSessionDescriptionInit | RTCIceCandidateInit }>; cursor?: number };
        if (typeof data.cursor === "number") signalCursorRef.current = data.cursor;
        for (const signal of data.signals ?? []) {
          if (signal.type === "viewer-join") await createPeer(signal.from);
          if (signal.type === "answer") { const peer = peersRef.current.get(signal.from); if (peer && peer.signalingState !== "closed") await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit); }
          if (signal.type === "candidate") { const peer = peersRef.current.get(signal.from); if (peer) await peer.addIceCandidate(signal.payload as RTCIceCandidateInit); }
        }
      } catch { /* viewer signaling retries on the next poll */ }
    };
    signalCursorRef.current = 0;
    void sendStatus(true);
    void poll();
    const pollTimer = window.setInterval(() => { if (!stopped) void poll(); }, 700);
    const heartbeat = window.setInterval(() => { if (!stopped) void sendStatus(true); }, 5000);
    return () => {
      stopped = true;
      window.clearInterval(pollTimer);
      window.clearInterval(heartbeat);
      peersRef.current.forEach((peer) => peer.close());
      peersRef.current.clear();
      void sendStatus(false);
    };
  }, [stream, clientId]);

  const startRecording = () => {
    if (!stream) return toast.error("شغّل الكاميرا أو مشاركة الشاشة أولاً");
    if (!window.MediaRecorder) return toast.error("التسجيل غير مدعوم في هذا المتصفح");
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
      setRecordedUrl(URL.createObjectURL(blob));
      toast.success("اكتمل التسجيل. يمكنك تنزيله أو إرساله إلى صانع المقاطع.");
    };
    recorder.start(1000);
    setIsRecording(true);
    toast.success("بدأ تسجيل الاستوديو");
  };

  const useRecording = async () => {
    if (!recordedUrl) return;
    const response = await fetch(recordedUrl);
    const file = new File([await response.blob()], "almoghani-live-recording.webm", { type: "video/webm" });
    loadClip(file);
    setTab("clips");
  };

  const loadClip = (file: File) => {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    const url = URL.createObjectURL(file);
    setClipFile(file);
    setClipUrl(url);
    setClipResult("");
    setClipStart(0);
    setClipEnd(0);
    if (clipVideo.current) clipVideo.current.src = url;
  };

  const onClipMetadata = () => {
    const duration = clipVideo.current?.duration || 0;
    setClipDuration(duration);
    setClipEnd(duration);
  };

  const createClip = async () => {
    const video = clipVideo.current;
    if (!video || !clipFile || !clipUrl) return toast.error("ارفع فيديو أولاً");
    if (!(clipEnd > clipStart) || clipEnd - clipStart > 600) return toast.error("حدد مدة صحيحة لا تتجاوز 10 دقائق");
    const capture = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream;
    if (!capture || !window.MediaRecorder) return toast.error("قص الفيديو غير مدعوم في هذا المتصفح. جرّب Chrome أو Edge.");
    setClipBusy(true);
    try {
      video.pause();
      if (Math.abs(video.currentTime - clipStart) > 0.05) {
        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(() => reject(new Error("SEEK_TIMEOUT")), 8000);
          video.addEventListener("seeked", () => { window.clearTimeout(timeout); resolve(); }, { once: true });
          video.currentTime = clipStart;
        });
      }
      const media = capture.call(video);
      const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm";
      const recorder = new MediaRecorder(media, { mimeType: mime });
      clipChunks.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) clipChunks.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(clipChunks.current, { type: "video/webm" });
        if (clipResult) URL.revokeObjectURL(clipResult);
        setClipResult(URL.createObjectURL(blob));
        setClipBusy(false);
        video.pause();
        toast.success("تم إنشاء المقطع. نزّله الآن.");
      };
      recorder.start(250);
      await video.play();
      const stopAtEnd = () => {
        if (video.currentTime >= clipEnd) {
          video.pause();
          video.removeEventListener("timeupdate", stopAtEnd);
          if (recorder.state === "recording") recorder.stop();
          media.getTracks().forEach((track) => track.stop());
        }
      };
      video.addEventListener("timeupdate", stopAtEnd);
    } catch {
      setClipBusy(false);
      toast.error("تعذر إنشاء المقطع. أعد المحاولة أو استخدم متصفحاً حديثاً.");
    }
  };

  return <div className="room-app studio-app" dir="rtl">
    <div className="cosmic-orb"/><div className="cosmic-stars"/>
    <main className="studio-shell">
      <header className="studio-header"><Link href="/" className="studio-back"><ArrowLeft size={16}/> العودة إلى ALMOGHANI LIVE</Link><div><span className="studio-kicker">ALMOGHANI / CREATOR TOOLS</span><h1>استوديو المغاني</h1><p>إنتاج البث وصناعة المقاطع في مساحة واحدة</p></div></header>
      <nav className="studio-tabs"><button className={tab === "director" ? "active" : ""} onClick={() => setTab("director")}><Radio size={17}/> المخرج الذكي</button><button className={tab === "clips" ? "active" : ""} onClick={() => setTab("clips")}><Clapperboard size={17}/> صانع المقاطع</button></nav>
      {tab === "director" ? <section className="studio-panel">
        <div className="studio-panel-head"><div><span className="studio-kicker">LIVE PRODUCTION</span><h2>المخرج الذكي للبث</h2><p>اجمع الكاميرا أو الشاشة مع الهوية البصرية وشريط المعلومات.</p></div><span className={`studio-live ${stream ? "on" : ""}`}><i/>{stream ? "مصدر نشط" : "بانتظار المصدر"}</span></div>
        <div className="director-preview"><video ref={directorVideo} autoPlay playsInline muted/><div className="director-overlay"><strong>{logoText || "ALMOGHANI LIVE"}</strong>{showTicker && <div className="director-ticker">{headline}</div>}</div>{!stream && <div className="director-empty"><Video size={38}/><b>مساحة معاينة البث</b><span>اختر مصدراً لبدء الاستوديو</span></div>}</div>
        <div className="studio-source-grid"><button className={sourceMode === "camera" ? "selected" : ""} onClick={() => setSourceMode("camera")}><Camera/> كاميرا وميكروفون</button><button className={sourceMode === "screen" ? "selected" : ""} onClick={() => setSourceMode("screen")}><MonitorUp/> مشاركة الشاشة</button><button className={sourceMode === "url" ? "selected" : ""} onClick={() => setSourceMode("url")}><Radio/> مصدر خارجي</button></div>
        {sourceMode === "url" && <input className="studio-input" dir="ltr" value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} placeholder="رابط مباشر لملف MP4 أو WebM"/>}
        <div className="studio-actions">{!stream ? <button className="studio-primary" onClick={startSource}><Play size={16}/> تشغيل المصدر</button> : <button className="studio-danger" onClick={stopSource}><Square size={15}/> إيقاف المصدر</button>}{stream && !isRecording && <button className="studio-primary" onClick={startRecording}><Radio size={16}/> تسجيل البث</button>}{isRecording && <button className="studio-danger" onClick={() => recorderRef.current?.stop()}><Square size={15}/> إيقاف التسجيل</button>}</div>
        <div className="studio-settings"><h3>هوية البث والطبقات</h3><label>اسم القناة أو الشعار<input className="studio-input" value={logoText} onChange={(e) => setLogoText(e.target.value)} /></label><label>نص الشريط السفلي<input className="studio-input" value={headline} onChange={(e) => setHeadline(e.target.value)}/></label><label className="studio-check"><input type="checkbox" checked={showTicker} onChange={(e) => setShowTicker(e.target.checked)}/> إظهار الشريط السفلي</label></div>
        {recordedUrl && <div className="studio-download"><span><Film size={18}/> التسجيل الأخير جاهز</span><div><a href={recordedUrl} download="almoghani-live-recording.webm"><Download size={15}/> تنزيل</a><button onClick={useRecording}>تحرير في صانع المقاطع</button></div></div>}
        <p className="studio-note"><Volume2 size={14}/> ملاحظة: المصدر الخارجي يجب أن يكون رابط ملف فيديو مباشر يدعم التشغيل عبر المتصفح؛ روابط صفحات المواقع لا تعمل كمصدر التقاط مباشر. هذه النسخة تنفذ المعاينة والتسجيل محلياً في المتصفح. يُرسل المصدر إلى غرفة البث الحالية عبر WebRTC؛ يحتاج المشاهدون إلى فتح صفحة ALMOGHANI LIVE نفسها.</p>
      </section> : <section className="studio-panel">
        <div className="studio-panel-head"><div><span className="studio-kicker">AI CLIP WORKSPACE</span><h2>صانع المقاطع</h2><p>ارفع فيديو أو استخدم تسجيل الاستوديو ثم حدد الجزء الذي تريد استخراجه.</p></div><span className="studio-live"><i/> تحرير محلي</span></div>
        <label className="studio-upload"><Upload size={26}/><b>اختر فيديو من جهازك</b><span>MP4 أو WebM أو MOV حسب دعم المتصفح</span><input type="file" accept="video/*" onChange={(e) => e.target.files?.[0] && loadClip(e.target.files[0])}/></label>
        {clipUrl && <><div className="clip-preview"><video ref={clipVideo} src={clipUrl} controls playsInline onLoadedMetadata={onClipMetadata}/></div><div className="clip-file-name">{clipFile?.name} · {fmt(clipDuration)}</div><div className="clip-range"><div className="clip-range-title"><b>تحديد المقطع</b><span>{fmt(clipStart)} — {fmt(clipEnd)}</span></div><label>بداية المقطع <input type="range" min={0} max={Math.max(clipDuration, 0.1)} step="0.1" value={clipStart} onChange={(e) => { const n = Number(e.target.value); setClipStart(Math.min(n, Math.max(0, clipEnd - 0.2))); if (clipVideo.current) clipVideo.current.currentTime = n; }}/></label><label>نهاية المقطع <input type="range" min={0} max={Math.max(clipDuration, 0.1)} step="0.1" value={clipEnd} onChange={(e) => { const n = Number(e.target.value); setClipEnd(Math.max(n, clipStart + 0.2)); }}/></label></div><div className="clip-format"><b>نسبة العرض المستهدفة</b><div>{["9:16", "16:9", "1:1"].map((ratio) => <button key={ratio} className={clipAspect === ratio ? "selected" : ""} onClick={() => setClipAspect(ratio)}>{ratio}</button>)}</div><small>اختيار النسبة هنا يحدد إعداد المشروع؛ القص الحالي يحافظ على أبعاد الفيديو الأصلي.</small></div><button className="studio-primary full" disabled={clipBusy} onClick={createClip}>{clipBusy ? "جارٍ إنشاء المقطع..." : <><Clapperboard size={16}/> استخراج المقطع المحدد</>}</button></>}
        {clipResult && <div className="studio-download"><span><Film size={18}/> المقطع جاهز للتنزيل</span><a href={clipResult} download="almoghani-clip.webm"><Download size={15}/> تنزيل المقطع</a></div>}
        <p className="studio-note"><Clapperboard size={14}/> ملاحظة: القص والتصدير يعملان محلياً. تحليل اللحظات المهمة، اكتشاف أفضل اللقطات، والترجمة التلقائية بالذكاء الاصطناعي تحتاج ربط خدمة معالجة فيديو وواجهة API؛ لم يتم تفعيلها دون مفاتيح الخدمة.</p>
      </section>}
      <footer className="studio-footer">ALMOGHANI LIVE · ALMOGHANI STUDIO</footer>
    </main>
  </div>;
}
