/** Live status strip (spec 2.3): green for done, amber for where the document stands now. */
export default function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex gap-2" aria-label="مسار المحضر">
      {steps.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'now' : 'todo';
        const tone = { done: 'bg-ok text-white', now: 'bg-warn text-navy font-bold', todo: 'bg-navy/10 text-navy/60' }[state];
        return (
          <li key={s} className={`flex-1 rounded-lg px-3 py-2 text-center text-sm ${tone}`} aria-current={state === 'now' ? 'step' : undefined}>
            {i + 1}. {s}
          </li>
        );
      })}
    </ol>
  );
}
