# Attention capture as friction removal — a mechanism teardown, and where friction goes back

2026-11-02. Companion to [01-untrap-features.md](01-untrap-features.md) and [02-literature-review.md](02-literature-review.md).
Every empirical claim carries a DOI inline. Where a mechanism is well-theorised but untested in this domain, it is labelled as such rather than dressed up.

---

## 0. The thesis

Engagement engineering is friction engineering. Every feature in the list — infinite scroll, recommended feeds, personalization, autoplay, Shorts — does the same kind of thing: it deletes a small cost that used to sit between a person and the next unit of content. None of them make the content better. They make the *path* cheaper.

That gives a precise target. A use episode has four points where friction can exist, plus one multiplier:

| Point | The cost that used to exist | What removed it |
|---|---|---|
| **Initiation** | Remembering to go, deciding to go, navigating there | Notification badges, one-tap entry, warm-start personalization |
| **Selection** | Forming an intention, naming a query, evaluating candidates | Recommended feed, personalized ranking |
| **Continuation** | Judging whether the last item was worth it | Variable reward structure, curiosity-gap thumbnails, social counters |
| **Termination** | Nothing — stopping used to be the default | Infinite scroll, autoplay, end-screen suggestions |
| **Cycle time** (multiplier) | Minutes per reinforcement trial | Short-form video |

The practical consequence for a plugin: **friction has to be reinjected at the specific point where it was removed.** A tool that adds friction at initiation (an opening delay) does nothing about termination (infinite scroll), and vice versa. "Add friction" is not one intervention; it is four, and they are independently defeatable.

---

## 1. Why friction is the right lever at all

The case does not rest on anything about screens. It rests on how large the behavioural consequences of trivial costs are.

- **Defaults.** Organ-donation consent rates differ enormously between opt-in and opt-out countries, with the default — not any difference in preference — doing the work ([10.1126/science.1091721](https://doi.org/10.1126/science.1091721)).
- **Enrollment inertia.** Switching 401(k) plans from opt-in to automatic enrollment produced large, persistent changes in participation, with most employees passively accepting whatever the default was ([10.1162/003355301753265543](https://doi.org/10.1162/003355301753265543)).

Both results say the same thing: a cost small enough to be rationally ignorable dominates behaviour anyway. That is the asymmetry a friction-based tool exploits.

The term of art for friction deployed *against* a person's interest is **sludge** ([10.1126/science.aau9241](https://doi.org/10.1126/science.aau9241)), with a formal auditing method attached ([10.1017/bpp.2019.32](https://doi.org/10.1017/bpp.2019.32)). What the plugin does is best described as *self-directed counter-sludge*: deliberately reintroducing costs that the platform spent engineering effort to remove. The sludge literature is normally about reducing friction; here the sign is flipped, and the same evidence about friction's power applies.

**Why it works on the person.** Behaviour on these surfaces is predominantly cue-triggered rather than deliberated. Smartphone use is organised around short, repetitive "checking habits" that make overall use pervasive ([10.1007/s00779-011-0412-2](https://doi.org/10.1007/s00779-011-0412-2)), and habits run off contextual cues without requiring an active goal ([10.1037/0033-295x.114.4.843](https://doi.org/10.1037/0033-295x.114.4.843)). Friction interrupts the cue→response chain and forces the slower reflective route to engage ([10.1207/s15327957pspr0803_1](https://doi.org/10.1207/s15327957pspr0803_1)) — which is the organising insight behind the whole digital-self-control-tool literature ([10.1145/3290605.3300361](https://doi.org/10.1145/3290605.3300361)).

This also explains why *information* is the weak intervention and *structure* is the strong one. A screen-time dashboard addresses the reflective system, which was never the system making the decision.

---

## 2. Mechanism teardown

### 2.1 Initiation: the cue is supplied for you

Pre-notification, going to a site required an internally generated cue. A badge or bell externalises that: the platform now initiates the episode on its own schedule.

Two costs follow. The obvious one is the session. The less obvious one is the interruption: performance on a task degrades from residue left by the prior task even after switching away ([10.1016/j.obhdp.2009.04.002](https://doi.org/10.1016/j.obhdp.2009.04.002)), so a two-minute check costs more than two minutes. Work on email shows that batching and self-interruption patterns, not just volume, drive the cost ([10.1145/2858036.2858262](https://doi.org/10.1145/2858036.2858262)), and that batching notifications rather than streaming them improves well-being ([10.1016/j.chb.2019.07.016](https://doi.org/10.1016/j.chb.2019.07.016)).

**Friction restored:** hide the notification bell and badge counts (removes the external cue); redirect the home page to a blank or custom page (removes the warm-start reward for a habitual visit); opening delay and typed entry confirmation (inserts a decision point where the habit expects none).

### 2.2 Selection: the recommender exists to make choosing unnecessary

This is the most consequential of the five, and the best documented — because the engineers published it.

**What the system optimises.** YouTube's published recommender architecture states plainly that ranking is trained on **expected watch time** rather than click-through rate, on the explicit grounds that CTR-optimised ranking promotes clickbait that users don't actually watch ([10.1145/2959100.2959190](https://doi.org/10.1145/2959100.2959190)). The production successor is a multitask ranking system that trades off multiple engagement and satisfaction objectives and explicitly corrects for the selection bias created by its own prior rankings ([10.1145/3298689.3346997](https://doi.org/10.1145/3298689.3346997)). This is as close to a stated objective function as this topic gets: the surface is built to maximise duration of consumption.

**How much of traffic it drives.** Measurement of YouTube's recommendation surface found it to be one of the principal drivers of views, with the related-video list a dominant source of a video's traffic ([10.1145/1879141.1879193](https://doi.org/10.1145/1879141.1879193)). The feed is not a convenience layered on search; it is the main path.

**Why removing a choice cost is not a neutral favour.** Personalization is justified by choice overload — large option sets can reduce satisfaction and the likelihood of choosing at all ([10.1037/0022-3514.79.6.995](https://doi.org/10.1037/0022-3514.79.6.995)), though the meta-analytic picture is that overload effects are real only under specific conditions rather than general ([10.1016/j.jcps.2014.08.002](https://doi.org/10.1016/j.jcps.2014.08.002)). The relevant point is structural rather than hedonic: **the act of choosing is also the act in which an intention gets formed.** Delete the choosing and you delete the intention-formation step along with it. What remains is consumption without a goal that could be satisfied — which is why a feed session has no natural completion condition.

**That engagement and preference actually diverge.** Engagement-optimised ranking amplifies divisive content relative to what users report wanting, and engagement is a poor proxy for stated satisfaction ([10.1093/pnasnexus/pgaf062](https://doi.org/10.1093/pnasnexus/pgaf062)). This is the empirical backing for the agency argument: the objective being maximised is not the user's.

**And that users can feel it, surface by surface.** YouTube users distinguished sharply between surfaces that supported their sense of agency — search, subscriptions — and surfaces that undermined it: the home feed, related videos, autoplay, Shorts ([10.1145/3411764.3445467](https://doi.org/10.1145/3411764.3445467)). Users' own phenomenology tracks the friction map.

**Friction restored:** hide the home feed; hide the related-videos sidebar; hide end-screen suggestions; redirect home to subscriptions or a blank page. The effect is to reinstate the search cost deliberately — you must now name what you want before you get anything. This is the single highest-leverage intervention available, because it restores intention formation rather than merely slowing consumption. It is also the most faithful implementation of the SwitchTube design, which split YouTube into an intentional-viewing mode and a browsing mode and let the user pick in advance ([10.1145/3544548.3580703](https://doi.org/10.1145/3544548.3580703)).

### 2.3 Continuation: the reward schedule makes "one more" cheap

Why does the next item always feel worth sampling? Because its value is uncertain, and uncertainty is itself motivating.

- Dopaminergic signalling encodes a **reward prediction error** — the gap between expected and received reward — not reward itself ([10.1126/science.275.5306.1593](https://doi.org/10.1126/science.275.5306.1593)).
- Crucially, a distinct dopaminergic response scales with **uncertainty**, peaking at intermediate reward probability ([10.1126/science.1077349](https://doi.org/10.1126/science.1077349)). A queue where roughly half the items are good is, mechanistically, more engaging than one where all of them are. A recommender tuned to perfect accuracy would be *less* compelling than one that is merely good.
- The gambling-structure literature names this as a design parameter rather than an accident: the structural characteristics of a machine — reinforcement schedule, event frequency, near-miss rate — predict behaviour over and above the player ([10.1007/bf01014863](https://doi.org/10.1007/bf01014863), [10.1007/s10899-022-10115-9](https://doi.org/10.1007/s10899-022-10115-9)).
- **Near-misses** are the sharpest case: outcomes that fall just short of a win increase motivation to continue and recruit the same brain circuitry as actual wins ([10.1016/j.neuron.2008.12.031](https://doi.org/10.1016/j.neuron.2008.12.031)). A video that was almost what you wanted is a near-miss, and it increases rather than decreases the pull of the next one.

Two cue systems sit on top of the schedule:

- **The curiosity gap.** Information-gap theory treats curiosity as an aversive state produced by awareness of a gap in one's knowledge, relieved by closing it ([10.1037/0033-2909.116.1.75](https://doi.org/10.1037/0033-2909.116.1.75)). Thumbnails and titles are manufactured gaps — this is what "clickbait" is, stated mechanistically. It is also the mechanism by which thumbnail degradation would work: blur, grayscale and opacity reduce the gap signal's salience before it is evaluated.
- **Social reward.** Social media engagement follows quantitative reward-learning dynamics, with likes functioning as the reinforcer and behaviour fitting standard reinforcement-learning models ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)). This is the mechanistic case for hiding like counts, subscriber counts and comment-vote counts — they are the reward signal, not decoration.
- **Open loops.** Unfinished tasks remain cognitively active in a way completed ones do not ([10.1037/11496-025](https://doi.org/10.1037/11496-025)). End-screen suggestions and "up next" deliberately create an unfinished-task state at precisely the moment a session would otherwise complete.

**Friction restored:** blur/grayscale/hide thumbnails; hide like, view and subscriber counts; hide comments; hide end-screen suggestions and cards. Note these restore *evaluative* friction — they make it harder to tell whether the next item is worth it, which is what makes sampling it feel less automatic.

### 2.4 Termination: the only point where the default was once "stop"

Pagination had a terminus. A video ended. Both were decision points where continuing required an affirmative act. Infinite scroll and autoplay are the inversion of that, and they are the most aggressive moves in the set because they do not add an incentive to continue — they **remove the moment at which continuing is a decision**.

The best-developed evidence for this mechanism is not from feeds; it is from consumption units.

- **Unit bias**: people consume one "unit" of a food largely independent of how big the unit is, which means whoever defines the unit defines the stopping rule ([10.1111/j.1467-9280.2006.01738.x](https://doi.org/10.1111/j.1467-9280.2006.01738.x)).
- The classic self-refilling-bowl experiment — where diners eating from bowls that invisibly refilled consumed substantially more without believing they had eaten more — is the exact analogue of an infinite feed ([10.1038/oby.2005.12](https://doi.org/10.1038/oby.2005.12)). **Reliability caveat:** that study comes from a lab subsequently found to have serious data-integrity problems, with multiple papers retracted — including a closely related serving-bowl-size study ([10.1001/jama.2018.14249](https://doi.org/10.1001/jama.2018.14249)). Treat the bowl result as illustrative only, and rest the mechanism on unit bias, which is independent of that lab.
- **Autoplay** is a default inversion, and the default literature above ([10.1126/science.1091721](https://doi.org/10.1126/science.1091721), [10.1162/003355301753265543](https://doi.org/10.1162/003355301753265543)) is the general evidence for how much that matters. Stopping now costs an action; continuing costs nothing.

Infinite scroll and autoplay are both named and taxonomised as attention-capture deceptive designs in the HCI literature ([10.1145/3544548.3580729](https://doi.org/10.1145/3544548.3580729)), within the broader dark-pattern taxonomies ([10.1145/3173574.3174108](https://doi.org/10.1145/3173574.3174108), [10.1145/3359183](https://doi.org/10.1145/3359183)).

**Honest gap:** I found no controlled experiment isolating infinite scroll or autoplay and measuring consumption against a paginated or non-autoplay control, on YouTube or elsewhere. The mechanism is well-theorised and the pattern is formally catalogued; the direct causal estimate does not exist in the literature I could reach. Anyone claiming a specific effect size for "disable infinite scroll" is extrapolating.

**Friction restored:** disable infinite scrolling (home, search, related, Shorts); disable autoplay; hide end-screen suggestions; cap feed rows and columns — which is the most literal possible intervention, since it reimposes a unit boundary where the platform deleted one.

### 2.5 Cycle time: short-form as a frequency multiplier

Shorts do not introduce a new mechanism. They compress the existing one. A ten-minute video is one reinforcement trial per ten minutes; a twenty-second Short is one trial per twenty seconds — a 30× increase in reinforcement events per unit time, with a swipe as the response.

Event frequency is explicitly one of the structural characteristics identified as driving gambling behaviour, which is why continuous-play machines are treated differently from low-frequency forms ([10.1007/bf01014863](https://doi.org/10.1007/bf01014863), [10.1007/s10899-022-10115-9](https://doi.org/10.1007/s10899-022-10115-9)). Vertical short-form also collapses selection into continuation: the swipe is not "which video next" but merely "next".

**Evidence caution:** the specific empirical claim that short-form video degrades attention remains preliminary ([10.1097/ebp.0000000000002493](https://doi.org/10.1097/ebp.0000000000002493)). The frequency argument is structural and borrowed from gambling; it is not a measured finding about Shorts.

**Friction restored:** redirect Shorts to the normal player (the strongest option — it converts a swipe-stream back into discrete units with a terminus); disable Shorts scrolling; hide Shorts shelves everywhere.

---

## 3. The friction ledger

Mapping the plugin's controls to the point they act on, with mechanism evidence and an honest strength rating.

The mechanism by which these controls add friction is **path length**: hiding a surface does not delete the content behind it, it removes a shortcut, so reaching that content now costs steps and a decision. [04-untrap-friction-audit.md](04-untrap-friction-audit.md) quantifies this per path and separates the minority of controls that delete information outright (like counts, badges) from the majority that lengthen a path.

| Friction point | Platform removed | Control that restores it | Mechanism evidence | Strength |
|---|---|---|---|---|
| Selection | Intention formation | Hide home feed; hide related sidebar; redirect home | Watch-time objective ([10.1145/2959100.2959190](https://doi.org/10.1145/2959100.2959190)); feed drives most views ([10.1145/1879141.1879193](https://doi.org/10.1145/1879141.1879193)); engagement ≠ satisfaction ([10.1093/pnasnexus/pgaf062](https://doi.org/10.1093/pnasnexus/pgaf062)); agency is surface-specific ([10.1145/3411764.3445467](https://doi.org/10.1145/3411764.3445467)) | **Highest** — mechanism documented by the platform's own engineers |
| Termination | The stopping decision | Disable infinite scroll; disable autoplay; cap feed rows | Unit bias ([10.1111/j.1467-9280.2006.01738.x](https://doi.org/10.1111/j.1467-9280.2006.01738.x)); default power ([10.1126/science.1091721](https://doi.org/10.1126/science.1091721)) | **High mechanism, no direct test** |
| Cycle time | Trial duration | Redirect Shorts to normal player; disable Shorts scroll | Event frequency as structural risk ([10.1007/bf01014863](https://doi.org/10.1007/bf01014863)) | Moderate — analogy from gambling |
| Continuation | Evaluative cost | Blur/grayscale/hide thumbnails | Curiosity gap ([10.1037/0033-2909.116.1.75](https://doi.org/10.1037/0033-2909.116.1.75)); one direct screen-time study ([10.1080/03623319.2020.1737461](https://doi.org/10.1080/03623319.2020.1737461)) | Moderate mechanism, one small study |
| Continuation | Reward signal | Hide likes, views, subscriber counts, comments | Social reward learning ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)); uncertainty-scaled reward response ([10.1126/science.1077349](https://doi.org/10.1126/science.1077349)) | Good mechanism, untested as an intervention |
| Initiation | The internal cue | Hide notification bell and badges | Notification batching improves well-being ([10.1016/j.chb.2019.07.016](https://doi.org/10.1016/j.chb.2019.07.016)); checking habits ([10.1007/s00779-011-0412-2](https://doi.org/10.1007/s00779-011-0412-2)) | Moderate |
| Initiation | The decision to enter | Opening delay; typed entry confirmation | Microboundaries ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)) | Good theory, thin empirics |

Reading the ledger: the plugin's **free** tier already covers the top two rows — feed, related videos, infinite scroll, Shorts, comments, end-screen suggestions. The friction points with the best mechanistic case are the ones that cost nothing (see [01-untrap-features.md](01-untrap-features.md) §4).

---

## 4. Four rules for friction that actually holds

1. **Put it at the decision point, not around it.** Friction works by converting an automatic action into a deliberate one, which requires it to land exactly where the automatic action would have fired ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)). A delay at app launch does nothing to a scroll already in progress. This is why per-element hiding beats a global time limit: it fires at every decision point, continuously, rather than once at the gate.
2. **Make complying cheap and removing it expensive.** This is the asymmetry the whole approach depends on, and it has a measured failure mode: users progressively weaken their own behaviour-change settings over time, while sincerely expecting to re-strengthen them soon ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)). Friction that takes one click to disable will be disabled. This is an argument about *where to put the undo cost*, not an argument for elaborate self-binding schemes.
3. **Don't tax the legitimate task.** The thing a per-element blocker gets right and a blanket blocker gets wrong: search and subscriptions stay fully usable, so the tool does not have to be switched off to get work done. The self-control-tool literature's recurring finding is that evaluations are short and abandonment is common ([10.1145/3571810](https://doi.org/10.1145/3571810)); a tool that obstructs the intended use is a tool that gets uninstalled.
4. **Expect the behaviour to move, and measure total time.** The cleanest null result in this literature is a platform-scoped limit that simply pushed activity onto another app, leaving total device time and well-being unchanged ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)). Friction on YouTube alone redirects; it does not necessarily reduce.

A fifth, from the tool-design literature: static configurations habituate. Rotating interventions preserved effectiveness but raised attrition ([10.1145/3274364](https://doi.org/10.1145/3274364)) — so periodic reconfiguration is worth more than a perfect one-time setup, and presets are the right primitive for that.

---

## 5. What is missing from the literature

1. **No isolating experiment on infinite scroll or autoplay.** The two most-cited mechanisms have no direct causal estimate I could find.
2. **No test of feed removal as an intervention.** SwitchTube prototyped intentional-vs-browse modes ([10.1145/3544548.3580703](https://doi.org/10.1145/3544548.3580703)) but is a proof of concept, not a trial. The most promising intervention in the ledger is the least tested.
3. **Social-counter hiding is untested.** Reward-learning theory supports it ([10.1038/s41467-020-19607-x](https://doi.org/10.1038/s41467-020-19607-x)); nobody appears to have run the manipulation.
4. **Unit-bias transfer to feeds is an analogy, not a finding.** The food-portion work is in a different domain, and the single most quotable study in it carries a lab-reliability problem ([10.1001/jama.2018.14249](https://doi.org/10.1001/jama.2018.14249)).
5. **Short-form effects lag the discourse** ([10.1097/ebp.0000000000002493](https://doi.org/10.1097/ebp.0000000000002493)).

If you wanted to generate the missing evidence with this plugin, the cheapest credible design is a within-subject A/B over presets — feed-on versus feed-off weeks, with logged time measured across *all* platforms rather than YouTube alone (rule 4), over at least four weeks, since one-day manipulations reliably show nothing while multi-week ones do ([10.1007/s41347-020-00189-w](https://doi.org/10.1007/s41347-020-00189-w), [10.1257/aer.20190658](https://doi.org/10.1257/aer.20190658)).

---

## Appendix: reference checking

Every DOI above was resolved against the Crossref REST API and matched on title, first author and year before citation; candidates that did not resolve to a matching record were dropped rather than cited from memory. Retraction status was checked via Crossref metadata for the portion-size studies, and the lab-reliability caveat in §2.4 is anchored to an actual retraction notice rather than to secondhand report.
