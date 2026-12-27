import type { ReactNode } from "react";
import { useNavigate } from "../nav.ts";

export function Tile(props: { href: string; title: string; children?: ReactNode }) {
  const go = useNavigate();
  return (
    <a
      className="tile"
      href={props.href}
      onClick={(e) => {
        e.preventDefault();
        go(props.href);
      }}
    >
      <h2>{props.title}</h2>
      {props.children ? <div className="tile-stats">{props.children}</div> : null}
    </a>
  );
}
