// Shared by the controls and the canvas: the replay length and the speed steps.

export const SPEEDS = [0.25, 0.5, 1, 2, 4];

// Nodes per second at speed 1: the whole build takes about eight seconds, whatever its size.
export const baseRate = (total: number) => Math.max(total / 8, 20);
