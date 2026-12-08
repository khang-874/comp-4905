// The number of points to build a tree from: a slider in steps, with the value beside it, so that only sizes the picture
// can show are possible.

import { Slider } from "@/components/ui/slider";
import { MAX_POINTS, POINTS_STEP } from "@/state/store";

export function PointsSlider({ value, onChange }: { value: number; onChange(n: number): void }) {
  return (
    <div className="flex items-center gap-2">
      <Slider
        aria-label="Points"
        min={POINTS_STEP}
        max={MAX_POINTS}
        step={POINTS_STEP}
        value={[value]}
        onValueChange={([n]) => onChange(n)}
      />
      <span className="w-12 shrink-0 text-right tabular-nums">{value.toLocaleString()}</span>
    </div>
  );
}
