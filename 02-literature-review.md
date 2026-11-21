# The psychology of attention-capturing social media, and what actually works against it

A literature review, 2026-11-02. Companion to [01-untrap-features.md](01-untrap-features.md).
Every empirical claim below carries a DOI at the point it is made. Where my reading of a result is weaker than the citation implies, I say so.

**This document surveys the field.** The mechanism-level analysis — how infinite scroll, recommended feeds and personalization each remove friction at a different point in a use episode, and where friction goes back — is in [03-friction-mechanisms.md](03-friction-mechanisms.md), which is the operative document for designing or evaluating a blocker.

---

## 1. Scope, and a warning about the word "addiction"

The folk framing — "social media is addictive" — is doing two jobs at once, and they come apart under scrutiny.

The first job is descriptive and well supported: these interfaces are *engineered* to maximise time-on-service, using reinforcement schedules and the removal of natural stopping points. That is a claim about design, and it is documented.

The second job is clinical: that heavy use constitutes a behavioural addiction comparable to gambling or substance disorder. That claim is contested, and the contest matters for choosing interventions.

The dominant measurement tradition derives from Griffiths' "components" model, which imports six substance-addiction criteria — salience, mood modification, tolerance, withdrawal, conflict, relapse — into behavioural domains ([10.1080/14659890500114359](https://doi.org/10.1080/14659890500114359)). Instruments built on it, such as the Bergen scales, find that "addictive" social media and gaming use correlates with ADHD, OCD, anxiety and depression symptoms ([10.1037/adb0000160](https://doi.org/10.1037/adb0000160)).

Three critiques have real force:

1. **Confirmatory criteria inflate prevalence.** Translating substance criteria onto a common, non-pathological behaviour generates false positives: "tolerance" and "salience" describe normal enthusiasm for a hobby. Billieux and colleagues set this out as overpathologising ([10.1556/2006.4.2015.009](https://doi.org/10.1556/2006.4.2015.009)), and a multi-author consensus piece asked how behavioural addiction can be conceptualised at all without pathologising ordinary behaviour ([10.1111/add.13763](https://doi.org/10.1111/add.13763)).
2. **Heavy use is often a coping response, not a primary disorder.** The compensatory internet use model argues that excessive use is downstream of unmet psychosocial needs, which predicts that treating the use alone will not help ([10.1016/j.chb.2013.10.059](https://doi.org/10.1016/j.chb.2013.10.059)). Problematic smartphone use is consistently entangled with anxiety and depression psychopathology ([10.1016/j.jad.2016.08.030](https://doi.org/10.1016/j.jad.2016.08.030)).
3. **Self-reported use is a poor measure of use.** Self-reports diverge systematically from logged device data, and the divergence is itself predicted by psychological state ([10.1016/j.chb.2020.106616](https://doi.org/10.1016/j.chb.2020.106616)). A large share of the literature measures a belief about use, not use.

Framing is not academic hygiene — it dictates intervention. If the problem is a disorder in the person, the lever is therapy. If the problem is a mismatch between interface design and human self-regulation, the lever is the interface. The evidence in §5 favours the second framing for most users, while leaving the first intact for a minority. Scales do show a global upward trend in problematic-use scores across 24 countries ([10.1016/j.chb.2021.107138](https://doi.org/10.1016/j.chb.2021.107138)), which is consistent with either reading.

For the rest of this review I use "attention capture" for the design property and "problematic use" for the person-level outcome, reserving "addiction" for the one place it is formally earned: the economic sense of habit formation plus time-inconsistent preferences (§3.4).

---

## 2. The supply side: what the design actually does

### 2.1 Variable reinforcement and the removal of stopping cues

The canonical analysis is Schüll's ethnography of machine gambling, which describes the "machine zone": a state of absorbed, self-forgetting play produced by rapid, continuous, variably rewarded interaction loops ([10.1515/9781400834655](https://doi.org/10.1515/9781400834655)). Slot design and feed design converge on the same primitives — fast cycle times, unpredictable payoff, and no natural terminus.

The structural insight is that the decisive variable is not the reward but the **absence of a stopping cue**. A paginated feed ends; an infinite feed never presents a decision point at which continuing requires an affirmative act. Autoplay goes further: it inverts the default, so that *stopping* is the action requiring effort.

### 2.2 Attention capture as a named design pattern

The HCI literature has formalised this. Gray and colleagues built the first widely used taxonomy of dark patterns from practitioner artefacts ([10.1145/3173574.3174108](https://doi.org/10.1145/3173574.3174108)); Mathur and colleagues then measured their prevalence at scale across 11,000 shopping sites ([10.1145/3359183](https://doi.org/10.1145/3359183)).

Most relevant here, Monge Roffarello and colleagues define and taxonomise *attention capture deceptive designs* specifically — the subclass whose aim is prolonging engagement rather than extracting a purchase or a consent ([10.1145/3544548.3580729](https://doi.org/10.1145/3544548.3580729)). Their catalogue maps almost one-to-one onto the surfaces UnTrap hides: infinite scroll, autoplay, recommendation feeds, playful notification badges, and "casino" reward presentation.

### 2.3 YouTube specifically

The sharpest study for present purposes is Lukoff and colleagues' investigation of *sense of agency* on YouTube ([10.1145/3411764.3445467](https://doi.org/10.1145/3411764.3445467)). Users distinguished sharply between parts of the interface where they felt in control and parts where they did not. Deliberate search and subscription browsing supported agency. The home feed, the related-videos sidebar, autoplay and Shorts undermined it. The finding is not "YouTube is bad" but that *agency is surface-specific within one product* — which is exactly the premise of a per-element blocker.

The same group then built the intervention implied by that finding. SwitchTube offered an "adaptable commitment interface": separate modes for intentional viewing versus browsing, letting the user bind their future self to the low-capture surface ([10.1145/3544548.3580703](https://doi.org/10.1145/3544548.3580703)). This is the closest academic analogue to UnTrap's presets-plus-schedules design.

### 2.4 The incentive asymmetry

Williams' argument is that the attention economy produces a systematic conflict between a platform's metric and a user's considered goals, so the user is in a defensive position by construction ([10.1017/9781108453004](https://doi.org/10.1017/9781108453004)). Monge Roffarello and De Russis make the applied version of the point: digital-wellbeing features shipped *by* the platform are structurally limited, because the vendor's revenue depends on the behaviour the feature is meant to reduce ([10.1145/3290605.3300616](https://doi.org/10.1145/3290605.3300616)).

This is the main theoretical argument for third-party tools over first-party screen-time dashboards. It is an argument from incentives, not from measured efficacy.

---

## 3. The demand side: why the design works on people

### 3.1 Dual-process architecture

Strack and Deutsch's reflective–impulsive model gives the standard account: behaviour is jointly determined by a slow reflective system operating on propositional knowledge and a fast impulsive system operating on associative links and motivational orientations ([10.1207/s15327957pspr0803_1](https://doi.org/10.1207/s15327957pspr0803_1)). Attention-capturing design targets the impulsive route — salient cues, immediate reward, minimal deliberation.

Lyngs and colleagues applied this framework directly to digital self-control tools, and it is the most useful single organising lens in this literature ([10.1145/3290605.3300361](https://doi.org/10.1145/3290605.3300361)). Their taxonomy sorts tools by *where in the loop* they act: blocking and removal (cut the impulsive trigger), self-tracking and goal-advancement (recruit the reflective system), and reward/punishment (change the payoff). The design prediction is that interventions acting on cues and defaults outperform interventions that merely supply information, because information enters through the weaker channel.

### 3.2 Habit, not deliberation

Wood and Neal's habit–goal interface explains why self-report and behaviour diverge: habits are cue-triggered, context-dependent, and run without a current goal being active ([10.1037/0033-295x.114.4.843](https://doi.org/10.1037/0033-295x.114.4.843)). Opening YouTube in a new tab is typically not a decision; it is a cue-response. Interventions that argue with the goal leave the cue untouched.

This gives the mechanism for why *removing the surface* beats *resolving to ignore the surface*: it deletes the cue rather than contesting the response.

### 3.3 The intention–behaviour gap and implementation intentions

The gap between intention and action narrows when the intention is specified as a concrete if–then plan tied to a situational cue. Gollwitzer's implementation-intentions work is the foundation ([10.1037/0003-066x.54.7.493](https://doi.org/10.1037/0003-066x.54.7.493)). Translated to this domain: "I'll use YouTube less" fails where "when I open YouTube, the home feed is a blank page and my subscriptions are the only entry point" succeeds, because the second is cue-bound and does not require in-the-moment resolve.

### 3.4 The one place "addiction" is formally earned

Allcott, Gentzkow and Song built and estimated an economic model of digital addiction with a randomised experiment ([10.1257/aer.20210867](https://doi.org/10.1257/aer.20210867)). Three results, quoted from their abstract:

- Temporary incentives to reduce social media use had **persistent** effects, indicating habit formation.
- Allowing people to **set limits on their own future screen time substantially reduced use**, indicating genuine self-control problems rather than simple preference.
- People were **inattentive to habit formation and partially unaware of their own self-control problems**.

Their model attributes **31% of social media use to self-control problems**. This is the strongest available evidence that demand for self-binding tools is rational rather than performative, and it is direct support for commitment features (schedules, locks, delays) over informational ones.

Hoong's experimental study of *soft* commitment devices for smartphone use sits in the same tradition ([10.1016/j.euroecorev.2021.103924](https://doi.org/10.1016/j.euroecorev.2021.103924)).

### 3.5 Switching costs

A background cost worth naming: attention residue. Leroy showed that performance on a new task suffers when cognitive residue from an unfinished prior task persists ([10.1016/j.obhdp.2009.04.002](https://doi.org/10.1016/j.obhdp.2009.04.002)). This is the mechanism by which a two-minute YouTube interruption costs more than two minutes — and the reason interventions targeting *interruption frequency* (notification suppression) matter independently of total time.

---

## 4. What the harm evidence does and does not support

This is where the public conversation and the literature diverge most, and it should calibrate how strongly any blocking tool is pitched.

**Cross-sectional associations are real but tiny.** Orben and Przybylski re-analysed three large representative datasets with specification-curve analysis and found that digital technology use explains well under 1% of the variation in adolescent well-being — an association comparable in size to mundane variables they used as benchmarks ([10.1038/s41562-018-0506-1](https://doi.org/10.1038/s41562-018-0506-1)). Their longitudinal follow-up found that the social-media-to-life-satisfaction effect is small and partly bidirectional ([10.1073/pnas.1902058116](https://doi.org/10.1073/pnas.1902058116)).

**The dose–response curve is not monotonic.** Przybylski and Weinstein's Goldilocks test found that moderate use was not harmful, with negative associations appearing only at high levels ([10.1177/0956797616678438](https://doi.org/10.1177/0956797616678438)). A pure "less is better" model is not supported.

**Longitudinal work does not find a strong within-person effect.** An eight-year longitudinal study found that increases in an individual's social media time did not predict increases in their mental health problems ([10.1016/j.chb.2019.106160](https://doi.org/10.1016/j.chb.2019.106160)). Other longitudinal work does find excessive use predicting depressive symptoms in adolescence ([10.1007/s10964-016-0494-2](https://doi.org/10.1007/s10964-016-0494-2)), so this is unsettled rather than resolved.

**The reviews disagree, and say so.** Orben's narrative review of reviews concluded that effects are small and the literature methodologically weak ([10.1007/s00127-019-01825-4](https://doi.org/10.1007/s00127-019-01825-4)). Odgers' assessment of the strong causal claim — that social media drove a teenage mental-illness epidemic — concluded the evidence does not establish it ([10.1038/d41586-024-00902-2](https://doi.org/10.1038/d41586-024-00902-2)). Clinical reviews take a more alarmed stance ([10.1503/cmaj.190434](https://doi.org/10.1503/cmaj.190434)).

**Short-form video and attention is a thin, young evidence base.** The question of whether short-form video use causes attention problems is being asked, but current answers are preliminary ([10.1097/ebp.0000000000002493](https://doi.org/10.1097/ebp.0000000000002493)). Confident claims about Shorts or TikTok specifically degrading attention are, at present, ahead of the data.

**The defensible summary.** Population-average harms from time-on-platform are small and contested. This does *not* undercut the case for a tool like UnTrap, but it does change its justification. The strong justification is not "social media causes depression"; it is the agency argument — the interface is built to maximise an objective the user did not choose, engagement-based ranking measurably diverges from what users say they want ([10.1093/pnasnexus/pgaf062](https://doi.org/10.1093/pnasnexus/pgaf062)), and ~31% of use is attributable to self-control failure the user would pay to avoid ([10.1257/aer.20210867](https://doi.org/10.1257/aer.20210867)). That is a preference-satisfaction argument, and it does not depend on a clinical effect size.

---

## 5. Interventions, ranked by evidence quality

### 5.1 Full abstinence and "digital detox": weaker than advertised

The results here are genuinely mixed, and the mix is instructive.

Positive: a one-week Facebook abstinence experiment found higher life satisfaction and more positive emotions ([10.1089/cyber.2016.0259](https://doi.org/10.1089/cyber.2016.0259)); a randomised one-week social media break improved well-being, depression and anxiety scores ([10.1089/cyber.2021.0324](https://doi.org/10.1089/cyber.2021.0324)); paid four-week Facebook deactivation improved subjective well-being and reduced post-experiment demand for the platform ([10.1257/aer.20190658](https://doi.org/10.1257/aer.20190658)).

Null: three preregistered field experiments (n = 600) found that single abstinence days produced **no** improvement in social relatedness, affect or day satisfaction relative to normal-use days ([10.1007/s41347-020-00189-w](https://doi.org/10.1007/s41347-020-00189-w)).

Mixed overall: a PRISMA systematic review of 21 digital-detox intervention studies found inconsistent effects across well-being, social relationships, self-control and performance ([10.1177/20501579211028647](https://doi.org/10.1177/20501579211028647)).

Read together: multi-week abstinence shows effects; one-day detoxes do not. Duration appears to matter more than the act of abstaining.

### 5.2 Time limits: reduce use, but watch for substitution

Hunt and colleagues limited Facebook, Instagram and Snapchat to 10 minutes per platform per day for three weeks and found reduced loneliness and depression ([10.1521/jscp.2018.37.10.751](https://doi.org/10.1521/jscp.2018.37.10.751)).

The important counterweight is Collis and Eggers' RCT, which tracked students' logged digital activity across three academic quarters with social media capped at 10 minutes per day. Treated participants **substituted into instant messaging, did not reduce total device time, and showed no significant effect on well-being or academic success** ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)).

The design lesson is specific and important for a tool like UnTrap: **an intervention scoped to one surface can be defeated by substitution onto another.** Blocking the YouTube home feed produces a different outcome depending on whether the freed attention goes to work or to Instagram. Nothing in a YouTube-only tool controls that.

### 5.3 Self-set limits: where the clean causal estimates happen to live

Self-binding is where the econometrics got done, so this subsection carries the tightest numbers in the review. That is a fact about research methods, not a claim that locks and timers are the best intervention — a time limit is a crude instrument compared with changing what the interface offers, and §5.2 shows a limit can achieve nothing at all. Read this as evidence that *friction works*, measured in the one place it was measurable.

Allowing users to set binding limits on their own future use substantially reduced use in a randomised experiment, which the authors interpret as revealing real self-control problems rather than mere preference ([10.1257/aer.20210867](https://doi.org/10.1257/aer.20210867)). Soft commitment devices show related effects ([10.1016/j.euroecorev.2021.103924](https://doi.org/10.1016/j.euroecorev.2021.103924)).

The known failure mode is also documented, and it generalises to *any* self-imposed friction. Kovacs and colleagues found that users **progressively weaken their own behaviour-change settings over time while expecting to re-strengthen them imminently** ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)). Earlier work from the same group found that *rotating* interventions preserved effectiveness against habituation, but increased attrition ([10.1145/3274364](https://doi.org/10.1145/3274364)).

The transferable lesson is about where the undo cost sits, not about locks specifically: friction a user can remove in one click gets removed, and a static configuration decays as the user habituates to it. Applied to element hiding, that argues for periodic reconfiguration and for making the settings panel harder to reach than the feed is to avoid.

### 5.4 Friction and microboundaries

Cox and colleagues argued for deliberately inserted "microboundaries" — small friction points that convert an automatic action into a deliberate one ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)). The mechanism is clean and follows directly from §3.1–3.2: friction interrupts the cue-response chain and hands control to the reflective system. Opening delays and typed entry confirmations are implementations of exactly this.

The caution is that the empirical base for friction specifically is thinner than its theoretical appeal, and friction is the intervention users most readily route around.

### 5.5 Notification and interruption management

Batching smartphone notifications rather than delivering them continuously improved well-being ([10.1016/j.chb.2019.07.016](https://doi.org/10.1016/j.chb.2019.07.016)). Mechanistically this attacks interruption frequency rather than session length, and connects to the attention-residue cost in §3.5.

### 5.6 Sensory degradation

Setting a phone display to grayscale reduced screen time in college students ([10.1080/03623319.2020.1737461](https://doi.org/10.1080/03623319.2020.1737461)). This is a single small study, not a literature. It is the only direct evidence I located for the family of interventions UnTrap implements as thumbnail grayscale, blur and opacity. Treat it as a plausible mechanism with one supporting result, not an established finding.

### 5.7 The tools as a class

The best synthesis is Monge Roffarello and colleagues' systematic review and meta-analysis of digital self-control tools ([10.1145/3571810](https://doi.org/10.1145/3571810)). It pools effects on reducing unwanted technology use and reaches three conclusions that should temper any claim made for a blocker:

1. The field over-focuses on overuse and self-monitoring, and under-explores other framings.
2. Evaluations are mostly short-term and use non-standardised measures, so long-run efficacy is largely unknown.
3. The business model of the platforms is a first-order constraint on what these tools can achieve, and is usually left out of the analysis.

---

## 6. Mapping the evidence onto a YouTube blocker

Ranking UnTrap's feature families (see [01-untrap-features.md](01-untrap-features.md)) by the strength of the evidence behind the *mechanism*:

| Intervention | Mechanism | Evidence |
|---|---|---|
| Hide home feed / related videos / Shorts | Removes the cue; targets the surfaces users report as agency-undermining | Strongest theoretical grounding — cue removal (§3.2) plus surface-specific agency findings ([10.1145/3411764.3445467](https://doi.org/10.1145/3411764.3445467)) |
| Disable infinite scroll / autoplay | Restores a stopping cue; un-inverts the default | Strong mechanism (§2.1), named as an attention-capture pattern ([10.1145/3544548.3580729](https://doi.org/10.1145/3544548.3580729)); no direct RCT located |
| Schedules, session caps, settings lock | Blunt instrument: caps exposure without changing what the interface offers | Tightest causal estimates in the literature ([10.1257/aer.20210867](https://doi.org/10.1257/aer.20210867)), but vulnerable to substitution (§5.2) and to settings decay ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)) |
| Opening delay, entry confirmation | Microboundary; shifts impulsive → reflective | Good theory ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)), thin empirics |
| Hide comments, likes, subscriber counts | Removes social-comparison and feedback rewards | Mechanistically plausible; I found no direct test of removing these elements on YouTube. Unsourced as a quantified claim. |
| Grayscale / blur thumbnails | Reduces sensory salience of the reward cue | One small study ([10.1080/03623319.2020.1737461](https://doi.org/10.1080/03623319.2020.1737461)) |
| Hide the notifications bell | Reduces interruption frequency | Supported by analogy to notification batching ([10.1016/j.chb.2019.07.016](https://doi.org/10.1016/j.chb.2019.07.016)) |
| Preset modes (intentional vs. browse) | Adaptable commitment interface | Directly prototyped and studied as SwitchTube ([10.1145/3544548.3580703](https://doi.org/10.1145/3544548.3580703)) |
| AI video summaries | Substitutes reading for watching | No evidence either way. It may reduce time-on-platform or may simply increase throughput. Untested. |

Four design principles fall out of the review. They are developed into a per-mechanism analysis in [03-friction-mechanisms.md](03-friction-mechanisms.md).

1. **Change the interface, don't ration the time.** Removing the surface beats resolving to ignore it (§3.2), and beats capping minutes — a cap leaves the capture mechanisms intact for whatever minutes remain. This is the best-supported principle in the review, and it is what UnTrap's free tier already does.
2. **Put friction at the decision point.** Friction works by converting an automatic action into a deliberate one, so it has to fire where the automatic action would ([10.1145/2851581.2892410](https://doi.org/10.1145/2851581.2892410)). Per-element hiding fires continuously; a gate fires once.
3. **Expect substitution and measure total time, not platform time.** The clearest null in this literature is a platform-scoped limit that simply moved the behaviour elsewhere ([10.1371/journal.pone.0272416](https://doi.org/10.1371/journal.pone.0272416)).
4. **Revisit the configuration; make undoing costlier than complying.** Static interventions habituate and users quietly loosen their own settings ([10.1145/3411764.3445695](https://doi.org/10.1145/3411764.3445695)); rotation preserves effect at the cost of attrition ([10.1145/3274364](https://doi.org/10.1145/3274364)).

---

## 7. Gaps worth knowing about

- **No RCT of per-element YouTube blocking exists**, as far as this review found. The mechanism evidence is strong; the end-to-end efficacy evidence for this specific intervention class is absent. SwitchTube is a proof of concept, not a trial ([10.1145/3544548.3580703](https://doi.org/10.1145/3544548.3580703)).
- **Comment and like-count removal is untested.** It is among the most common things these tools do and among the least studied.
- **Short-form video effects are under-evidenced** relative to how confidently they are discussed ([10.1097/ebp.0000000000002493](https://doi.org/10.1097/ebp.0000000000002493)).
- **Measurement is the bottleneck.** Self-reported use is unreliable ([10.1016/j.chb.2020.106616](https://doi.org/10.1016/j.chb.2020.106616)), and self-control-tool evaluations lack standardised measures and long follow-ups ([10.1145/3571810](https://doi.org/10.1145/3571810)). Any serious personal evaluation should use logged time across *all* platforms, over at least four weeks, given that one-day interventions reliably show nothing ([10.1007/s41347-020-00189-w](https://doi.org/10.1007/s41347-020-00189-w)) and multi-week ones do ([10.1257/aer.20190658](https://doi.org/10.1257/aer.20190658)).
- **A note on the literature's own incentives.** The digital-wellbeing field has flagged that platform business models constrain what any tool can achieve, and that this is usually excluded from analysis ([10.1145/3571810](https://doi.org/10.1145/3571810), [10.1145/3290605.3300616](https://doi.org/10.1145/3290605.3300616)). The same scepticism applies to vendor claims made by third-party blockers, including the discrepancy documented in §4 of the companion feature review.

---

## Appendix: how the references were checked

Every DOI above was resolved against the Crossref REST API (`https://api.crossref.org/works/{DOI}`) and matched on title, first author and year before being cited. Candidate references that did not resolve to a matching record were dropped rather than cited from memory; the places where that left a gap are labelled "no direct test" or "untested" in §6 and §7 rather than filled. Where I quote a finding closely (Allcott et al. 2022, Collis & Eggers 2022, Przybylski et al. 2021, Radtke et al. 2021), the wording comes from the Crossref-held abstract for that DOI, not from recollection.
