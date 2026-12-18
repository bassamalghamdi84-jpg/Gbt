
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Expand,
  Eye,
  EyeOff,
  LayoutGrid,
  Link2,
  LockKeyhole,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Palette,
  PanelRight,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Settings2,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";

type Section = { id: string; icon: string; title: string; btnText: string; url: string; hidden?: boolean };
type PaletteKey = "pink" | "emerald" | "gold" | "purple";

const EMBED_BROADCAST_SECTION: Section = { id: "embed-broadcast", icon: "📡", title: "البث المباشر المضمّن", btnText: "تشغيل هنا", url: "https://almoghani.net/bth-embed" };

const DEFAULT_SECTIONS: Section[] = [
  { id: "net", icon: "🌐", title: "ALMOGHANI NET", btnText: "تشغيل هنا", url: "https://almoghani.net" },
  { id: "live", icon: "📡", title: "ALMOGHANI LIVE", btnText: "تشغيل هنا", url: "https://almoghani.net/live" },
  { id: "screen-1", icon: "🖥️", title: "مشاركة الشاشة 1", btnText: "تشغيل هنا", url: "https://almoghani.net/bth" },
  { id: "screen-2", icon: "🎛️", title: "مشاركة الشاشة 2", btnText: "تشغيل هنا", url: "https://almoghani-live-control.lovable.app" },
  { id: "screen-3", icon: "📺", title: "مشاركة الشاشة 3", btnText: "تشغيل هنا", url: "https://almoghani.lovable.app" },
  { id: "voice", icon: "🎙️", title: "تغيير الصوت", btnText: "تشغيل هنا", url: "https://almoghani.net/mic" },
  EMBED_BROADCAST_SECTION,
];

const paletteColors: Record<PaletteKey, { accent: string; soft: string; glow: string }> = {
  pink: { accent: "#f43f5e", soft: "#fda4af", glow: "rgba(244,63,94,.28)" },
  emerald: { accent: "#10b981", soft: "#6ee7b7", glow: "rgba(16,185,129,.25)" },
  gold: { accent: "#d4af37", soft: "#f3d26b", glow: "rgba(212,175,55,.24)" },
  purple: { accent: "#8b5cf6", soft: "#c4b5fd", glow: "rgba(139,92,246,.25)" },
};

const storageKey = "almoghani_live_room_v4";
const broadcastRoom = "main";

function waitForIceGathering(peer: RTCPeerConnection) {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onStateChange = () => {
      if (peer.iceGatheringState === "complete") {
        peer.removeEventListener("icegatheringstatechange", onStateChange);
        resolve();
      }
    };
    peer.addEventListener("icegatheringstatechange", onStateChange);
  });
}

function safeLoadSections(): Section[] {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed?.sections) && parsed.sections.length) {
      return parsed.sections.some((section: Section) => section.id === EMBED_BROADCAST_SECTION.id)
        ? parsed.sections
        : [...parsed.sections, EMBED_BROADCAST_SECTION];
    }
    return DEFAULT_SECTIONS;
  } catch {
    return DEFAULT_SECTIONS;
  }
}

export default function Home() {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [sections, setSections] = useState<Section[]>(safeLoadSections);
  const [isLive, setIsLive] = useState(false);
  const [sourceLabel, setSourceLabel] = useState("جاهز");
  const [streamUrl, setStreamUrl] = useState("");
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [broadcastRole, setBroadcastRole] = useState<"host" | null>(null);
  const [clientId] = useState(() => {
    try {
      return crypto.randomUUID();
    } catch {
      return `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  });
  const [muted, setMuted] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [adminOpen, setAdminOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [adminTab, setAdminTab] = useState<"sections" | "stream" | "theme">("sections");
  const [palette, setPalette] = useState<PaletteKey>("pink");
  const [layout, setLayout] = useState<"grid" | "compact">("grid");
  const [stageRatio, setStageRatio] = useState<"default" | "wide" | "portrait">("default");
  const [stageMinimized, setStageMinimized] = useState(false);
  const [newSection, setNewSection] = useState({ icon: "🌐", title: "", url: "" });
  const [shareCopied, setShareCopied] = useState(false);
  const [quickView, setQuickView] = useState<Section | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const signalCursorRef = useRef(0);
  const joinedHostRef = useRef<string | null>(null);

  const colors = paletteColors[palette];
  const visibleSections = sections.filter((section) => !section.hidden);
  const duration = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  const shareUrl = useMemo(() => `${window.location.origin}${window.location.pathname}#room=almoghani`, []);

  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.palette) setPalette(parsed.palette);
        if (parsed.layout) setLayout(parsed.layout);
      } catch { /* use defaults */ }
    }
  }, []);

  useEffect(() => {
    if (!quickView) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [quickView]);

  useEffect(() => {
    if (!isLive) return;
    const interval = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(interval);
  }, [isLive]);

  useEffect(() => {
    return () => screenStream?.getTracks().forEach((track) => track.stop());
  }, [screenStream]);

  useEffect(() => {
    screenStreamRef.current = screenStream;
  }, [screenStream]);

  const persist = (nextSections = sections, nextPalette = palette, nextLayout = layout) => {
    localStorage.setItem(storageKey, JSON.stringify({ sections: nextSections, palette: nextPalette, layout: nextLayout }));
  };

  const notify = (message: string) => toast(message, { duration: 2200 });

  const postStatus = async (active: boolean, sourceLabel: string) => {
    try {
      await fetch("/api/broadcast/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room: broadcastRoom, clientId, active, sourceLabel }),
      });
    } catch {
      notify("تعذر الاتصال بخادم البث");
    }
  };

  const postSignal = async (to: string | undefined, type: string, payload: unknown) => {
    try {
      await fetch("/api/broadcast/signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room: broadcastRoom, from: clientId, to, type, payload }),
      });
    } catch {
      notify("تعذر إرسال إشارة البث");
    }
  };

  const createHostPeer = async (viewerId: string) => {
    const stream = screenStreamRef.current;
    if (!stream) return;
    peerConnectionsRef.current.get(viewerId)?.close();
    const peer = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });
    peerConnectionsRef.current.set(viewerId, peer);
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    peer.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(peer.connectionState)) {
        peer.close();
        peerConnectionsRef.current.delete(viewerId);
      }
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIceGathering(peer);
    await postSignal(viewerId, "offer", peer.localDescription);
  };

  useEffect(() => {
    if (broadcastRole !== "host") return;
    let stopped = false;
    const pollHostSignals = async () => {
      try {
        const response = await fetch(`/api/broadcast/signals?room=${broadcastRoom}&clientId=${clientId}&cursor=${signalCursorRef.current}`, { cache: "no-store" });
        const data = await response.json() as { signals?: Array<{ id: number; from: string; type: string; payload: any }>; cursor?: number };
        if (typeof data.cursor === "number") signalCursorRef.current = data.cursor;
        for (const signal of data.signals ?? []) {
          if (signal.type === "viewer-join") {
            await createHostPeer(signal.from);
          } else if (signal.type === "answer") {
            const peer = peerConnectionsRef.current.get(signal.from);
            if (peer && peer.signalingState !== "closed") await peer.setRemoteDescription(signal.payload);
          } else if (signal.type === "candidate") {
            const peer = peerConnectionsRef.current.get(signal.from);
            if (peer && signal.payload) await peer.addIceCandidate(signal.payload);
          }
        }
      } catch {
        if (!stopped) notify("تعذر قراءة إشارات المشاهدين");
      }
    };
    signalCursorRef.current = 0;
    void postStatus(true, "مشاركة الشاشة");
    void pollHostSignals();
    const pollTimer = window.setInterval(pollHostSignals, 700);
    const heartbeatTimer = window.setInterval(() => void postStatus(true, "مشاركة الشاشة"), 5_000);
    return () => {
      stopped = true;
      window.clearInterval(pollTimer);
      window.clearInterval(heartbeatTimer);
      peerConnectionsRef.current.forEach((peer) => peer.close());
      peerConnectionsRef.current.clear();
      void postStatus(false, "جاهز");
    };
  }, [broadcastRole, clientId]);
