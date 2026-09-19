import { createContext, useContext } from "react";

export const Navigate = createContext<(href: string) => void>(() => {});
export const IncludeDepth = createContext(0);

export function useNavigate() {
  return useContext(Navigate);
}
