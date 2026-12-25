"use client";

import { useEffect, useRef } from "react";

/** The title of the page while they pick from a list. The server gives the same one to a link that opens it. */
export function useTitle(title: string) {
  const was = useRef(title);
  useEffect(() => {
    if (was.current !== title) document.title = `${title} | Callback`;
    was.current = title;
  }, [title]);
}
