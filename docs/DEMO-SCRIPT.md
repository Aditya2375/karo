# Three minute demo script

Rehearse this twice before you touch the stage. Every line below is what you say out loud.

## Before you start (30 seconds, while the judges settle)
1. `npm start`. Chrome opens by itself, and the page says "connected".
2. Check the mic: press it once, say "test", watch the transcript appear, then stop.
3. Have the bill page ready in a second tab? No. Let the agent open it. The point is that you never touch the browser.

## 0:00-0:20 The frame
> "India has about 170 million people who get their digital work done through someone else.
> A translated page fixes reading. Nothing fixes finishing. So we built Karo: you say the task
> in Hinglish, and a real browser does it."

## 0:20-1:15 PNR, the real site
Press the mic and say, in your normal voice:
> "PNR check kar do, 4658384611"

What they see: the number appears as a transcript, Karo reads it back digit by digit, and asks
sahi hai. Say **"haan"**. Chrome opens the real enquiry page, fills the number, and Karo reads the
status back in Hinglish.

## 1:15-1:35 The correction beat (do not skip this)
Say the number again with one digit wrong on purpose, then correct it:
> "PNR check kar do, 4658384612" ... Karo reads it back ... **"nahi, do hai"**

What they see: Karo takes the corrected number, reads the new one back, and only then touches the
site. Say this line while it happens:
> "That is a 20 to 30 percent word error rate in a noisy hall, handled instead of hidden."

## 1:35-2:35 The money path
> "bijli ka bill bhar do, 840 rupaye"

What they see: the bill page opens, the account comes from the saved profile, the amount is
filled, Karo reads the amount back, and then it **stops**. The gate appears. Nothing has been
paid.

Say: "Nothing moves until I say yes." Then press the mic and say **"haan"**. The receipt appears.

## 2:35-3:00 The refusal (the strongest twenty seconds)
> "bijli ka bill bhar do, 840 rupaye"

When the gate appears, say **"nahi"**. Nothing happens. Then say:
> "The gate is not a dialog. A yes mints a single-use token, and the bill service rejects a
> payment without one. That is tested, not promised."

## If something breaks
- **Wifi dies**: say "the network just went, here is the recorded run", and play
  `artifacts/karo-demo-fallback.mp4`. Then continue with the bill demo, which is local and cannot fail.
- **Mic dies**: type in the fallback box. Do not apologise, just say "typing is the fallback, voice
  is the product".
- **Site changed**: Karo says so in one line. Move to the bill demo. Do not debug on stage.
- **Wrong amount read back**: that is the product working. Say "it caught me", correct it, move on.

## Three lines to have ready for questions
- "Why voice and not translation?" Translation fixes reading. Nothing fixes completing.
- "Why not a general browser agent?" Because a general agent cannot tell you whether a step worked.
  Every step here has a post-condition checked against the page.
- "Why not book tickets?" IRCTC's terms prohibit automation and a booking needs a live OTP. We read,
  we never book, and the money path is a local page behind a gate.
