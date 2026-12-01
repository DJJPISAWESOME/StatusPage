// The Board's frame takes its colour from the page on screen: each page reports its state field
// (calm, attention, problem, neutral) or, for weather, the colour of the sky.
import { getContext, setContext } from 'svelte';
import type { Field } from '../sentences/types';

const KEY = Symbol('board-frame');

export class Frame {
  field = $state<Field>('neutral');
  sky = $state<string | null>(null);
  set(field: Field, sky: string | null = null): void {
    this.field = field;
    this.sky = sky;
  }
}

export const provideFrame = (frame: Frame): Frame => setContext(KEY, frame);
export const useFrame = (): Frame => getContext<Frame>(KEY);
