// Play, pause, step, speed and a scrubber for the build replay.

import { Pause, Play, Route, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useStore } from "@/state/store";
import { SPEEDS } from "./replay";

export function BuildControls({ total, stepSize }: { total: number; stepSize: number }) {
  const replayStep = useStore((s) => s.replayStep);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const setReplay = useStore((s) => s.setReplay);
  const pointSize = useStore((s) => s.pointSize);
  const setPointSize = useStore((s) => s.setPointSize);
  const showOpPath = useStore((s) => s.showOpPath);
  const setShowOpPath = useStore((s) => s.setShowOpPath);

  const seek = (step: number) => setReplay({ replayStep: Math.min(total, Math.max(0, step)), viewLevel: null });
  return (
    <div className="flex items-center gap-1.5 px-2.5 pb-2">
      <Button
        variant="outline"
        size="icon-xs"
        aria-label={playing ? "Pause" : replayStep >= total ? "Replay" : "Play"}
        onClick={() => {
          if (playing) setReplay({ playing: false });
          else setReplay({ playing: true, viewLevel: null, replayStep: replayStep >= total ? 0 : replayStep });
        }}
      >
        {playing ? <Pause /> : <Play />}
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Step back"
        onClick={() => (setReplay({ playing: false }), seek(replayStep - stepSize))}
      >
        <SkipBack />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Step forward"
        onClick={() => (setReplay({ playing: false }), seek(replayStep + stepSize))}
      >
        <SkipForward />
      </Button>
      <Slider
        className="mx-1 flex-1"
        min={0}
        max={Math.max(total, 1)}
        step={1}
        value={[replayStep]}
        onValueChange={([v]) => (setReplay({ playing: false }), seek(v))}
        aria-label="Build progress"
      />
      <Button
        variant={showOpPath ? "outline" : "ghost"}
        size="icon-xs"
        aria-label={showOpPath ? "Hide operation path" : "Show operation path"}
        aria-pressed={showOpPath}
        title={showOpPath ? "Hide operation path" : "Show operation path"}
        onClick={() => setShowOpPath(!showOpPath)}
      >
        <Route />
      </Button>
      <Slider
        className="mx-1 w-16"
        min={1}
        max={16}
        step={1}
        value={[pointSize]}
        onValueChange={([v]) => setPointSize(v)}
        aria-label="Point size"
        title={`Point size: ${pointSize}px`}
      />
      <Button
        variant="ghost"
        size="xs"
        className="w-10 tabular-nums"
        aria-label="Replay speed"
        onClick={() => setReplay({ speed: SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] })}
      >
        {speed}×
      </Button>
    </div>
  );
}
