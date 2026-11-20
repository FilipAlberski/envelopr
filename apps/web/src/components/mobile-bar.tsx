import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useIsDesktop } from "@/hooks/use-media-query";

interface Slots {
  title: HTMLElement | null;
  actions: HTMLElement | null;
  /** How many pages currently fill the bar (the shell shows a default title otherwise). */
  users: number;
}

const MobileBarContext = createContext<{
  slots: Slots;
  setTitle: (element: HTMLElement | null) => void;
  setActions: (element: HTMLElement | null) => void;
  register: () => () => void;
}>({
  slots: { title: null, actions: null, users: 0 },
  setTitle: () => {},
  setActions: () => {},
  register: () => () => {},
});

/** Holds the phone top bar's slots so pages can put their own title and actions there. */
export function MobileBarProvider({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [users, setUsers] = useState(0);
  const register = useCallback(() => {
    setUsers((count) => count + 1);
    return () => setUsers((count) => count - 1);
  }, []);
  const value = useMemo(
    () => ({ slots: { title, actions, users }, setTitle, setActions, register }),
    [title, actions, users, register],
  );
  return <MobileBarContext.Provider value={value}>{children}</MobileBarContext.Provider>;
}

/** The phone top bar: the page's title on the left, its actions on the right. */
export function MobileBarSlots({
  fallback,
  trailing,
}: {
  fallback: ReactNode;
  trailing?: ReactNode;
}) {
  const { slots, setTitle, setActions } = useContext(MobileBarContext);
  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <div ref={setTitle} className="flex min-w-0 items-center gap-1 empty:hidden" />
        {slots.users === 0 && fallback}
      </div>
      <div ref={setActions} className="flex shrink-0 items-center gap-0.5 empty:hidden" />
      {trailing}
    </>
  );
}

/**
 * Puts a page's title and actions into the phone top bar instead of a big heading.
 * Renders nothing on desktop, where pages keep their own header.
 */
export function MobileBar({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  const isDesktop = useIsDesktop();
  const { slots, register } = useContext(MobileBarContext);
  useEffect(() => (isDesktop ? undefined : register()), [isDesktop, register]);
  if (isDesktop) return null;
  return (
    <>
      {slots.title &&
        createPortal(
          typeof title === "string" ? (
            <h1 className="truncate text-base font-semibold">{title}</h1>
          ) : (
            title
          ),
          slots.title,
        )}
      {slots.actions && actions && createPortal(actions, slots.actions)}
    </>
  );
}
