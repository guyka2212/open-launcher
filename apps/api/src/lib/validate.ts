import { validator } from "hono/validator";
import type { ValidationTargets } from "hono";
import type { z } from "zod";
import { ApiError } from "./errors";

/** zod-backed request validator. Failures become a 400 with per-field messages. */
export const validate = <T extends z.ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) =>
  validator(target, (value) => {
    const r = schema.safeParse(value);
    if (!r.success) {
      throw new ApiError(
        400,
        "invalid_input",
        "Some fields are invalid",
        r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      );
    }
    return r.data as z.output<T>;
  });
