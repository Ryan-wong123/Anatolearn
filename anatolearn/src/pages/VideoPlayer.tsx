import RequestState from '../components/RequestState';
import { useResource } from '../hooks/useResource';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../api/api';
import Breadcrumbs from '../components/Breadcrumbs';
import { useAssetLink } from '../hooks/useAssetLink';

interface Video {
  id: number;
  title: string;
  description: string | null;
  video_path: string;
  captions_path: string | null;
  thumbnail_path: string | null;
  created_at: string;
  resume_position?: number;
}

export default function VideoPlayer() {
  const { videoId } = useParams();
  const navigate = useNavigate();

  const [mediaError, setMediaError] = useState('');
  const [mediaRevision, setMediaRevision] = useState(0);
  const fetchVideo = useCallback(() => {
    const id=Number(videoId);
    return Number.isSafeInteger(id) && id>0 ? api.getVideo(id) : Promise.reject(new Error('Invalid video identifier.'));
  },[videoId]);
  const {data:video,loading,error:loadError,reload} = useResource<Video|null>(fetchVideo,null,videoId);

  const videoRef = useRef<HTMLVideoElement>(null);
  const videoLink = useAssetLink(video?.video_path);
  const captionsLink = useAssetLink(video?.captions_path);
  const linkRefreshes = useRef(0);
  const pendingResume = useRef(0);
  // Captions fetched cross-origin (S3) need CORS mode on the video element; same-origin files do not.
  const crossOrigin = captionsLink.url?.startsWith('http') ? 'anonymous' as const : undefined;
  const mediaReady = Boolean(videoLink.url) && (!video?.captions_path || captionsLink.url !== null);
  const lastSaved = useRef(0);
  const savePosition = useCallback((target?: HTMLVideoElement | null) => {
    const element = target ?? videoRef.current;
    if (!video || !element || video.resume_position === undefined || !Number.isFinite(element.currentTime)) return;
    // Restart from the beginning once the video has effectively finished.
    const finished = Number.isFinite(element.duration) && element.currentTime >= element.duration - 2;
    const position = finished ? 0 : Math.floor(element.currentTime);
    if (position === lastSaved.current) return;
    lastSaved.current = position;
    api.saveVideoProgress(video.id, position).catch(() => undefined);
  }, [video]);
  useEffect(() => {
    const element = videoRef.current; // the ref is already cleared when cleanup runs on route change
    const onHide = () => savePosition(element);
    const timer = window.setInterval(() => { if (element && !element.paused) savePosition(element); }, 10000);
    window.addEventListener('pagehide', onHide);
    return () => { window.clearInterval(timer); window.removeEventListener('pagehide', onHide); savePosition(element); };
  }, [savePosition]);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full">
      <Breadcrumbs items={[{ label: 'Videos', to: '/videos' }, { label: video?.title ?? 'Video' }]} />
      <button
        onClick={() => navigate('/videos')}
        className="mb-6 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Videos
      </button>

      {!video && <h1 className="mb-3 text-2xl font-bold text-slate-900 dark:text-slate-100">Video</h1>}
      <RequestState loading={loading} error={loadError} onRetry={reload} label="video" />
      {mediaError && video && <div role="alert" className="mb-3 text-red-600 dark:text-red-400">{mediaError}<button className="ml-3 underline" onClick={()=>{setMediaError('');setMediaRevision(value=>value+1);}}>Retry playback</button></div>}
      {video && (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        {mediaReady && <video
          key={`${video.id}-${mediaRevision}-${videoLink.url}`}
          crossOrigin={crossOrigin}
          ref={videoRef}
          onLoadedMetadata={(event) => {
            // After a link refresh, continue from where playback stopped; otherwise from the saved position.
            const resume = pendingResume.current > 0 ? pendingResume.current : (video.resume_position ?? 0);
            const refreshed = pendingResume.current > 0;
            pendingResume.current = 0;
            const { duration } = event.currentTarget;
            if (resume > 0 && (!Number.isFinite(duration) || resume < duration - 2)) event.currentTarget.currentTime = resume;
            lastSaved.current = Math.floor(resume);
            if (refreshed) void event.currentTarget.play().catch(() => undefined);
          }}
          onPause={() => savePosition()}
          onEnded={() => savePosition()}
          aria-label={video.title}
          onCanPlay={()=>setMediaError('')}
          onError={(event) => {
            // A presigned link may have expired mid-playback: get a new one (a few times) and resume instead of failing.
            if (videoLink.presigned && linkRefreshes.current < 3) {
              linkRefreshes.current += 1;
              pendingResume.current = event.currentTarget.currentTime;
              void videoLink.refresh();
              return;
            }
            setMediaError('This video could not be played. Check that the media format is valid.');
          }}
          controls
          className="w-full bg-black"
          poster={video.thumbnail_path ? `${video.thumbnail_path}` : undefined}
        >
          <source src={videoLink.url ?? undefined} type={video.video_path.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4'} />
          {captionsLink.url && <track kind="captions" src={captionsLink.url} srcLang="en" label="English captions" default />}
          Your browser does not support the video tag.
        </video>}

        <div className="p-6">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 font-display">
            {video.title}
          </h1>

          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {video.description || 'No description provided.'}
          </p>
        </div>
      </div>)}
    </div>
  );
}
