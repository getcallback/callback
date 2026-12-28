"use client";

import { useState } from "react";
import { oneAtATime } from "./once.mjs";
import { landed } from "./use-router";

/** One press at a time, for as long as this is on the screen. `tell` hears when it waits. */
export const useOnce = (tell?: (busy: boolean) => void) => useState(() => oneAtATime(landed, tell))[0];
