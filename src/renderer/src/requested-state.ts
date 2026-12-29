// A switch or tick flips only once its change lands, so put it back for now.
export function requestedState(event: Event, current: boolean): boolean {
  const control = event.target as HTMLInputElement;
  const requested = control.checked;
  control.checked = current;

  return requested;
}
