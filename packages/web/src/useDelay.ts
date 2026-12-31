import { useEffect, useState } from "react";

/** Whether something has been there for this long, in milliseconds, without another taking its place. */
export function useDelay(value: object | undefined, delay: number) {
  const [waited, setWaited] = useState<object>();
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setWaited(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return value !== undefined && waited === value;
}
