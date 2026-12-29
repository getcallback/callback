import { BriefcaseBusiness, Building2, CircleUserRound, History, MessagesSquare, Phone, Send, Settings, Sun, type LucideIcon } from "lucide-react";

/** The sign of each place, the same in the menu and in "Go to". */
export const SIGNS: Record<string, LucideIcon> = { "/": Sun, "/jobs": BriefcaseBusiness, "/companies": Building2, "/applications": Send, "/interviews": MessagesSquare, "/you": CircleUserRound, "/settings": Settings, "/applications/call": Phone, "/activity": History };

/** That of the page an address is on, or of the place it belongs to. */
export const signOf = (address: string) => { const path = address.split(/[?#]/)[0]; return SIGNS[path] ?? SIGNS[`/${path.split("/")[1]}`]; };
