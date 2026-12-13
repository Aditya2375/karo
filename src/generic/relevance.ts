/**
 * Is this text actually an answer to the question that was asked?
 *
 * Grounding alone is not enough. A page's own name is on the page, so it passes
 * a containment check and is still not the answer. These rules are cheap and
 * they are the difference between "the mode worked" and "the mode found some
 * words". When they cannot tell, the step fails, because a wrong answer costs
 * more than a refusal.
 */
export interface Relevant {
  ok: boolean;
  reason: string;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function relevance(want: string, answer: string, pageTitle: string): Relevant {
  const a = norm(answer);
  const q = want.toLowerCase();

  if (a.length < 3) return { ok: false, reason: "jawab bahut chhota hai" };

  // A wall is not a page. Bot checks, consent screens and "enable JavaScript"
  // notices are the most common way a browser agent reports a confident success
  // on a site that never loaded, so they are rejected as answers outright.
  if (
    /(malicious bots|security service to protect|unusual traffic|access denied|request blocked|enable javascript|verify you are (a )?human|captcha|are you a robot|before you continue|accept all cookies|consent to the use of cookies)/i.test(
      answer,
    )
  ) {
    return { ok: false, reason: "site ne bot check ya consent wall dikhaya, asli content nahi" };
  }

  // The site's own name is not an answer, unless the page title was the ask.
  const title = norm(pageTitle);
  const words = a.split(/\s+/).filter(Boolean).length;
  // A site's own name is short and lives in the page title. A sentence that
  // happens to appear in the title as well is still a real answer.
  const looksLikeSiteName = a === title || (title.includes(a) && words <= 3);
  if (title && looksLikeSiteName && !/page title|title of the page/.test(q)) {
    return { ok: false, reason: `page ka apna naam mila ("${answer.slice(0, 40)}"), jawab nahi` };
  }

  if (/price|amount|kitna|kitne|cost|fare|rupees|₹/.test(q) && !/\d/.test(a)) {
    return { ok: false, reason: "price poocha gaya, jawab mein koi number nahi" };
  }
  if (/how many|kitne|count|number of/.test(q) && !/\d/.test(a)) {
    return { ok: false, reason: "ginti poochi gayi, jawab mein number nahi" };
  }
  if (/date|kab|when|deadline/.test(q) && !/(\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\b\d{1,2}:\d{2}\b|\d{4}-\d{2}-\d{2})/i.test(a)) {
    // A year inside a headline is not a date. The answer has to look like one.
    return { ok: false, reason: "date poochi gayi, jawab mein date jaisa kuch nahi" };
  }
  if (/status|running|kahan/.test(q) && !/(running|yet to start|reached|departed|late|platform|chart|cnf|wl|rac|on time|delayed|\d)/i.test(a)) {
    return { ok: false, reason: "status poocha gaya, jawab status jaisa nahi" };
  }

  return { ok: true, reason: "question ke shape se match karta hai" };
}
