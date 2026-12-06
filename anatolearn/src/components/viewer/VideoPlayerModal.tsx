import { useRef, useState } from 'react';
import Dialog from '../Dialog';
import { useAssetLink } from '../../hooks/useAssetLink';
import type { LinkedVideo } from './types';

interface VideoPlayerModalProps {
  video: LinkedVideo;
  onClose: () => void;
}

// A presigned link can expire while the video plays; ask for a new one a couple of times and carry on from the same position.
const MAX_LINK_REFRESHES = 3;

export default function VideoPlayerModal({ video, onClose }: VideoPlayerModalProps) {
  const [error,setError] = useState(false);
  const videoLink = useAssetLink(video.video_path);
  const captionsLink = useAssetLink(video.captions_path);
  const refreshes = useRef(0);
  const resumeAt = useRef(0);
  // Captions fetched cross-origin (S3) need CORS mode on the video element; same-origin files do not.
  const crossOrigin = captionsLink.url?.startsWith('http') ? 'anonymous' as const : undefined;
  const handleError = (element: HTMLVideoElement) => {
    if (videoLink.presigned && refreshes.current < MAX_LINK_REFRESHES) {
      refreshes.current += 1;
      resumeAt.current = element.currentTime;
      void videoLink.refresh();
      return;
    }
    setError(true);
  };
  return (
    <Dialog onClose={onClose} className="fixed inset-0 bg-slate-900/80 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
          <h2 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">{video.title}</h2>
          <button
            onClick={onClose}
            className="text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 text-sm"
          >
            Close
          </button>
        </div>
        {error && <p role="alert" className="p-3 text-sm text-red-600 dark:text-red-400">This video could not be played.</p>}
        {videoLink.url && (video.captions_path ? captionsLink.url !== null : true) && <video
          key={videoLink.url}
          aria-label={video.title}
          src={videoLink.url}
          crossOrigin={crossOrigin}
          onLoadedMetadata={(event) => { if (resumeAt.current > 0) { event.currentTarget.currentTime = resumeAt.current; resumeAt.current = 0; void event.currentTarget.play().catch(() => undefined); } }}
          onError={(event) => handleError(event.currentTarget)}
          controls
          autoPlay
          className="w-full"
        >
          {captionsLink.url && <track kind="captions" src={captionsLink.url} srcLang="en" label="English captions" default />}
        </video>}
      </div>
    </Dialog>
  );
}
