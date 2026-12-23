import { useEffect, useRef, useState } from 'react';
import type { DeviceTarget } from '@shared/recording';
import { formatNumber } from '@shared/i18n';
import { useI18n } from '../i18n';

type Phase = 'idle' | 'armed' | 'recording' | 'paused' | 'stopped' | 'saving';

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

function useElapsed(phase: Phase) {
  const [elapsed, setElapsed] = useState(0);
  const acc = useRef(0);
  const since = useRef<number | null>(null);
  useEffect(() => {
    if (phase === 'recording') since.current = Date.now();
    else if (since.current !== null) {
      acc.current += Date.now() - since.current;
      since.current = null;
    }
    if (phase === 'idle' || phase === 'armed') acc.current = 0;
    setElapsed(acc.current);
    if (phase !== 'recording') return;
    const timer = setInterval(() => setElapsed(acc.current + (Date.now() - (since.current ?? Date.now()))), 250);
    return () => clearInterval(timer);
  }, [phase]);
  return elapsed;
}

/** Records exactly the given preview panes (one, or side by side), never anything else on screen. */
export function RecorderPanel({ paneIds, name, onArmedChange }: { paneIds: string[]; name: string; onArmedChange: (armed: boolean) => void }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('idle');
  const [frames, setFrames] = useState(true);
  const [touches, setTouches] = useState(true);
  const [ffmpeg, setFfmpeg] = useState<boolean | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [trim, setTrim] = useState<[number, number]>([0, 0]);
  const [message, setMessage] = useState<string | null>(null);
  const elapsed = useElapsed(phase);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const cleanup = useRef<() => void>(() => {});

  useEffect(() => void window.synapse.recorder.ffmpeg().then(setFfmpeg), []);
  useEffect(() => onArmedChange(phase === 'armed' || phase === 'recording' || phase === 'paused'), [phase, onArmedChange]);
  useEffect(() => () => cleanup.current(), []);

  const start = async () => {
    setMessage(null);
    const armed = await window.synapse.recorder.arm(paneIds);
    if (armed !== paneIds.length) {
      setMessage(t('rec.unavailable'));
      await window.synapse.recorder.disarm();
      return;
    }
    const streams: MediaStream[] = [];
    try {
      for (let i = 0; i < paneIds.length; i++) streams.push(await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false }));
    } catch {
      streams.forEach((s) => s.getTracks().forEach((tr) => tr.stop()));
      await window.synapse.recorder.disarm();
      setMessage(t('rec.unavailable'));
      return;
    }
    await window.synapse.recorder.disarm();
    if (touches) for (const id of paneIds) await window.synapse.recorder.indicators(id, true);

    // Composite the captured previews on a canvas: side by side, aspect ratio kept, optional device frames.
    const videos = await Promise.all(
      streams.map(
        (stream) =>
          new Promise<HTMLVideoElement>((resolve) => {
            const v = document.createElement('video');
            v.muted = true;
            v.srcObject = stream;
            v.onloadedmetadata = () => void v.play().then(() => resolve(v));
          }),
      ),
    );
    const pad = frames ? 28 : 0;
    const gap = videos.length > 1 ? 24 : 0;
    const height = Math.max(...videos.map((v) => v.videoHeight)) + pad * 2;
    const width = videos.reduce((w, v) => w + v.videoWidth + pad * 2, 0) + gap * (videos.length - 1);
    const canvas = document.createElement('canvas');
    canvas.width = width + (width % 2);
    canvas.height = height + (height % 2);
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      ctx.fillStyle = frames ? '#0f1012' : '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      let x = 0;
      for (const v of videos) {
        const w = v.videoWidth + pad * 2;
        if (frames) {
          ctx.fillStyle = '#26272b';
          ctx.beginPath();
          ctx.roundRect(x + 4, 4, w - 8, height - 8, 36);
          ctx.fill();
        }
        ctx.drawImage(v, x + pad, pad + (height - pad * 2 - v.videoHeight) / 2, v.videoWidth, v.videoHeight);
        x += w + gap;
      }
    };
    const timer = setInterval(draw, 1000 / 30);
    const output = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(output, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    chunks.current = [];
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.onstop = () => {
      clearInterval(timer);
      streams.forEach((s) => s.getTracks().forEach((tr) => tr.stop()));
      if (touches) for (const id of paneIds) void window.synapse.recorder.indicators(id, false);
      const blob = new Blob(chunks.current, { type: 'video/webm' });
      setVideo(URL.createObjectURL(blob));
      setPhase('stopped');
    };
    // If a captured preview disappears, the recording stops instead of capturing anything else.
    for (const s of streams)
      s.getVideoTracks()[0]!.addEventListener('ended', () => {
        if (rec.state !== 'inactive') {
          setMessage(t('rec.targetGone'));
          rec.stop();
        }
      });
    cleanup.current = () => {
      if (rec.state !== 'inactive') rec.stop();
    };
    recorder.current = rec;
    rec.start(500);
    setPhase('recording');
  };

  if (phase === 'idle')
    return (
      <div className="recorder">
        <button type="button" className="button button--small" disabled={paneIds.length === 0} onClick={() => setPhase('armed')}>
          ● {t('rec.record')}
        </button>
        {message && <span className="problem">{message}</span>}
      </div>
    );

  if (phase === 'armed')
    return (
      <div className="recorder recorder--armed" role="group" aria-label={t('rec.record')}>
        <span>{t('rec.boundary', { count: paneIds.length })}</span>
        <label className="toolbar__check">
          <input type="checkbox" checked={frames} onChange={(e) => setFrames(e.target.checked)} />
          {t('rec.frames')}
        </label>
        <label className="toolbar__check">
          <input type="checkbox" checked={touches} onChange={(e) => setTouches(e.target.checked)} />
          {t('rec.touches')}
        </label>
        <button type="button" className="button button--primary button--small" onClick={() => void start()}>
          {t('rec.start')}
        </button>
        <button type="button" className="button button--small" onClick={() => setPhase('idle')}>
          {t('preview.restartCancel')}
        </button>
        {ffmpeg === false && <span className="problem">{t('rec.noFfmpeg')}</span>}
        {message && <span className="problem">{message}</span>}
      </div>
    );

  if (phase === 'recording' || phase === 'paused')
    return (
      <div className="recorder recorder--live" role="group" aria-label={t('rec.record')}>
        <span className={`rec-dot ${phase === 'paused' ? 'rec-dot--paused' : ''}`} aria-hidden="true" />
        <span role="timer" aria-live="off" data-testid="rec-elapsed">
          {clock(elapsed)}
        </span>
        {phase === 'recording' ? (
          <button
            type="button"
            className="button button--small"
            onClick={() => {
              recorder.current?.pause();
              setPhase('paused');
            }}
          >
            {t('rec.pause')}
          </button>
        ) : (
          <button
            type="button"
            className="button button--small"
            onClick={() => {
              recorder.current?.resume();
              setPhase('recording');
            }}
          >
            {t('rec.resume')}
          </button>
        )}
        <button type="button" className="button button--primary button--small" onClick={() => recorder.current?.stop()}>
          {t('rec.stop')}
        </button>
        <span className="hint">{phase === 'paused' ? t('rec.pausedHint') : t('rec.liveHint')}</span>
      </div>
    );

  return (
    <RecordingReview
      video={video}
      duration={duration}
      onDuration={(d) => {
        setDuration(d);
        setTrim([0, d]);
      }}
      trim={trim}
      setTrim={setTrim}
      ffmpeg={ffmpeg}
      saving={phase === 'saving'}
      message={message}
      onSave={async () => {
        if (!video) return;
        setPhase('saving');
        try {
          const buffer = await new Blob(chunks.current, { type: 'video/webm' }).arrayBuffer();
          const saved = await window.synapse.recorder.exportWeb(buffer, { trimStart: trim[0] > 0.05 ? trim[0] : undefined, trimEnd: trim[1] < duration - 0.05 ? trim[1] : undefined }, name);
          setMessage(saved ? t('exp.saved', { path: saved }) : null);
          setPhase(saved ? 'idle' : 'stopped');
          if (saved) {
            URL.revokeObjectURL(video);
            setVideo(null);
          }
        } catch (err) {
          setMessage(String(err));
          setPhase('stopped');
        }
      }}
      onDiscard={() => {
        if (video) URL.revokeObjectURL(video);
        chunks.current = [];
        setVideo(null);
        setPhase('idle');
      }}
    />
  );
}

function RecordingReview(props: {
  video: string | null;
  duration: number;
  onDuration: (d: number) => void;
  trim: [number, number];
  setTrim: (t: [number, number]) => void;
  ffmpeg: boolean | null;
  saving: boolean;
  message: string | null;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const { t, locale } = useI18n();
  const { video, duration, trim, setTrim } = props;
  const s = (n: number) => formatNumber(Math.round(n * 10) / 10, locale);
  return (
    <div className="recorder recorder--review" role="group" aria-label={t('rec.review')}>
      {video && (
        <video
          className="rec-video"
          src={video}
          controls
          muted
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            // WebM from MediaRecorder reports Infinity until seeked to the end once.
            if (!Number.isFinite(v.duration)) {
              v.currentTime = 1e9;
              v.ontimeupdate = () => {
                v.ontimeupdate = null;
                props.onDuration(v.duration);
                v.currentTime = 0;
              };
            } else props.onDuration(v.duration);
          }}
          data-testid="rec-video"
        />
      )}
      <div className="toolbar">
        <label>
          <span>{t('rec.trimStart')}</span>
          <input type="range" min={0} max={duration || 0} step={0.1} value={trim[0]} onChange={(e) => setTrim([Math.min(Number(e.target.value), trim[1] - 0.5), trim[1]])} aria-valuetext={`${s(trim[0])} s`} />
        </label>
        <label>
          <span>{t('rec.trimEnd')}</span>
          <input type="range" min={0} max={duration || 0} step={0.1} value={trim[1]} onChange={(e) => setTrim([trim[0], Math.max(Number(e.target.value), trim[0] + 0.5)])} aria-valuetext={`${s(trim[1])} s`} />
        </label>
        <span className="hint" data-testid="rec-length">
          {t('rec.length', { seconds: s(Math.max(0, trim[1] - trim[0])) })}
        </span>
      </div>
      <div className="actions">
        <button type="button" className="button button--primary" disabled={props.saving || props.ffmpeg === false} onClick={props.onSave}>
          {props.saving ? t('rec.saving') : t('rec.save')}
        </button>
        <button type="button" className="button" disabled={props.saving} onClick={props.onDiscard}>
          {t('rec.discard')}
        </button>
        {props.ffmpeg === false && <span className="problem">{t('rec.noFfmpeg')}</span>}
        {props.message && <span className="hint">{props.message}</span>}
      </div>
    </div>
  );
}

/** Device screen recording through the simulator's or emulator's own recorder (segments for pause). */
export function useDeviceRecorder(target: DeviceTarget) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('idle');
  const [id, setId] = useState<string | null>(null);
  const [result, setResult] = useState<{ path: string; url: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const elapsed = useElapsed(phase);
  const api = window.synapse.recorder;
  const guard = async (fn: () => Promise<void>) => {
    try {
      setMessage(null);
      await fn();
    } catch (err) {
      setMessage(String(err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
  };
  const label = `${t('rec.record')}: ${target.name}`;
  const live = (phase === 'recording' || phase === 'paused') && id;
  return {
    idle: phase === 'idle',
    start: () => guard(async () => (setId(await api.deviceStart(target)), setPhase('recording'))),
    /** Time, pause and stop: always in sight while recording. */
    controls: live ? (
      <div className="recorder device-bar__rec" role="group" aria-label={label}>
        <span className={`rec-dot ${phase === 'paused' ? 'rec-dot--paused' : ''}`} aria-hidden="true" />
        <span role="timer">{clock(elapsed)}</span>
        {phase === 'recording' ? (
          <button type="button" className="button button--small" onClick={() => guard(async () => (await api.devicePause(id), setPhase('paused')))}>
            {t('rec.pause')}
          </button>
        ) : (
          <button type="button" className="button button--small" onClick={() => guard(async () => (await api.deviceResume(id), setPhase('recording')))}>
            {t('rec.resume')}
          </button>
        )}
        <button
          type="button"
          className="button button--small"
          onClick={() =>
            guard(async () => {
              setPhase('saving');
              const done = await api.deviceFinish(id, {});
              setResult({ path: done.path, url: URL.createObjectURL(new Blob([done.bytes], { type: 'video/mp4' })) });
              setPhase('stopped');
            })
          }
        >
          {t('rec.stop')}
        </button>
      </div>
    ) : phase === 'saving' ? (
      <span className="working">{t('rec.saving')}</span>
    ) : null,
    /** The finished video, and what went wrong or where it was saved. */
    review: (
      <>
        {phase === 'stopped' && result && id && (
          <div className="recorder recorder--review" role="group" aria-label={label}>
            <video className="rec-video" src={result.url} controls muted />
            <div className="actions">
              <button
                type="button"
                className="button button--primary button--small"
                onClick={() =>
                  guard(async () => {
                    const saved = await api.deviceSave(id, result.path, target.name);
                    if (saved) {
                      setMessage(t('exp.saved', { path: saved }));
                      setPhase('idle');
                      setResult(null);
                    }
                  })
                }
              >
                {t('rec.save')}
              </button>
              <button
                type="button"
                className="button button--small"
                onClick={() =>
                  guard(async () => {
                    await api.deviceDiscard(id);
                    setPhase('idle');
                    setResult(null);
                  })
                }
              >
                {t('rec.discard')}
              </button>
            </div>
          </div>
        )}
        {message && <span className="problem">{message}</span>}
      </>
    ),
  };
}
