import {
  afterNextRender,
  Component,
  ElementRef,
  inject,
  input,
  OnDestroy,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { COMPLETION_PERCENT, TrainingApiService } from '../../../core/training/training-api.service';

/** The parts of the YouTube IFrame API this player uses. */
interface YtPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  destroy(): void;
}

interface YtNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YtPlayer }) => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: () => void;
      };
    },
  ) => YtPlayer;
  PlayerState: { PLAYING: number; PAUSED: number; ENDED: number };
}

type YoutubeWindow = Window & { YT?: YtNamespace; onYouTubeIframeAPIReady?: () => void };

const PROGRESS_INTERVAL_MS = 30_000;
let apiReady: Promise<YtNamespace> | null = null;

/** Loads https://www.youtube.com/iframe_api once for the whole app. */
function loadYoutubeApi(): Promise<YtNamespace> {
  const host = window as YoutubeWindow;
  if (host.YT?.Player) {
    return Promise.resolve(host.YT);
  }
  apiReady ??= new Promise<YtNamespace>((resolve, reject) => {
    const previous = host.onYouTubeIframeAPIReady;
    host.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(host.YT as YtNamespace);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      apiReady = null;
      reject(new Error('YouTube API unavailable'));
    };
    document.head.appendChild(script);
  });
  return apiReady;
}

/**
 * Plays a YouTube video or playlist and saves how much was watched:
 * every 30 s while playing, and on pause or end. The server marks the course
 * completed at 80 %.
 */
@Component({
  selector: 'app-youtube-player',
  template: `
    <div class="player-shell">
      @if (state() === 'loading') {
        <div class="player-status"><span class="loading-dot"></span>Chargement de la vidéo…</div>
      }
      @if (state() === 'error') {
        <div class="player-status error" role="alert">
          Impossible de charger la vidéo. Vérifiez votre connexion internet.
        </div>
      }
      <div class="player-frame" [class.hidden]="state() !== 'ready'">
        <div #container></div>
      </div>
    </div>
    <div class="player-progress">
      <div class="progress" role="progressbar" aria-label="Progression de la formation" [attr.aria-valuenow]="watched()" aria-valuemin="0" aria-valuemax="100">
        <span [style.width.%]="watched()" [class.done]="completed()"></span>
      </div>
      <span>
        @if (completed()) {
          Formation terminée
        } @else {
          {{ watched() }} % regardé · terminée à {{ completionPercent }} %
        }
      </span>
    </div>
  `,
  styles: `
    :host { display: block; }
    .player-shell { aspect-ratio: 16 / 9; background: var(--ink); border-radius: 0.8rem; overflow: hidden; position: relative; }
    .player-frame, .player-frame > div, .player-frame ::ng-deep iframe { height: 100%; width: 100%; }
    .player-frame.hidden { visibility: hidden; }
    .player-status { align-items: center; color: #cbd5e1; display: flex; font-size: 0.88rem; gap: 0.6rem; inset: 0; justify-content: center; padding: 1rem; position: absolute; text-align: center; }
    .player-status.error { color: #fecaca; }
    .loading-dot { animation: pulse 1.1s ease-in-out infinite; background: var(--accent-line); border-radius: 50%; height: 0.55rem; width: 0.55rem; }
    @keyframes pulse { 50% { opacity: 0.35; } }
    .player-progress { align-items: center; color: var(--text-3); display: flex; font-size: 0.8rem; gap: 0.8rem; margin-top: 0.8rem; }
    .progress { background: var(--surface-3); border-radius: 999px; flex: 1; height: 0.45rem; overflow: hidden; }
    .progress span { background: var(--accent); border-radius: inherit; display: block; height: 100%; transition: width 300ms ease; }
    .progress span.done { background: var(--success-strong); }
  `,
})
export class YoutubePlayerComponent implements OnDestroy {
  private readonly api = inject(TrainingApiService);
  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('container');

  readonly enrollmentId = input.required<string>();
  readonly videoId = input<string | null>();
  readonly playlistId = input<string | null>();
  readonly initialPercent = input(0);
  readonly initiallyCompleted = input(false);
  /** Emitted after each saved progress, with the new percent and whether the course is completed. */
  readonly progressSaved = output<{ watchedPercent: number; completed: boolean }>();

  readonly completionPercent = COMPLETION_PERCENT;
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly watched = signal(0);
  readonly completed = signal(false);

  private player?: YtPlayer;
  private timer?: ReturnType<typeof setInterval>;
  private destroyed = false;

  constructor() {
    afterNextRender(() => {
      this.watched.set(this.initialPercent());
      this.completed.set(this.initiallyCompleted());
      loadYoutubeApi()
        .then((yt) => this.createPlayer(yt))
        .catch(() => this.state.set('error'));
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.saveProgress();
    this.stopTimer();
    this.player?.destroy();
  }

  private createPlayer(yt: YtNamespace): void {
    if (this.destroyed) {
      return;
    }
    const playlist = this.playlistId();
    const playerVars: Record<string, string | number> = { rel: 0, playsinline: 1 };
    if (playlist) {
      playerVars['list'] = playlist;
      playerVars['listType'] = 'playlist';
    }
    this.player = new yt.Player(this.container().nativeElement, {
      videoId: this.videoId() ?? undefined,
      playerVars,
      events: {
        onReady: ({ target }) => {
          this.state.set('ready');
          // Resume where the learner stopped (single videos only).
          const duration = target.getDuration();
          if (this.videoId() && !this.completed() && this.watched() > 0 && duration > 0) {
            target.seekTo(Math.floor((this.watched() / 100) * duration), true);
          }
        },
        onStateChange: ({ data }) => {
          if (data === yt.PlayerState.PLAYING) {
            this.startTimer();
          } else if (data === yt.PlayerState.PAUSED || data === yt.PlayerState.ENDED) {
            this.stopTimer();
            this.saveProgress();
          }
        },
        onError: () => this.state.set('error'),
      },
    });
  }

  private startTimer(): void {
    this.timer ??= setInterval(() => this.saveProgress(), PROGRESS_INTERVAL_MS);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private saveProgress(): void {
    if (!this.player || this.completed()) {
      return;
    }
    const duration = this.player.getDuration();
    if (!duration) {
      return;
    }
    const percent = Math.min(100, Math.round((this.player.getCurrentTime() / duration) * 100));
    if (percent <= this.watched()) {
      return;
    }
    this.api.updateProgress(this.enrollmentId(), percent).subscribe({
      next: (enrollment) => {
        const completed = enrollment.status === 'COMPLETED';
        this.watched.set(enrollment.watchedPercent);
        this.completed.set(completed);
        if (completed) {
          this.stopTimer();
        }
        this.progressSaved.emit({ watchedPercent: enrollment.watchedPercent, completed });
      },
    });
  }
}
