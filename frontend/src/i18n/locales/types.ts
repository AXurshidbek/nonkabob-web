import type { Messages } from "./en";

type Widen<T> = T extends string ? string : T extends readonly string[] ? string[] : { [K in keyof T]: Widen<T[K]> };

/** Every locale must provide exactly the keys of the English source. */
export type LocaleMessages = Widen<Messages>;
