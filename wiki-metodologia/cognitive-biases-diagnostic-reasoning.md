# Cognitive Biases in Diagnostic Reasoning

**Summary**: Nine key cognitive biases that distort clinical reasoning, with evidence-based prompting strategies to mitigate each; developed from structured physician-LLM dialogue frameworks designed to improve diagnostic accuracy.

**Sources**: Prompting strategies and dialogues for the most relevant biases.docx

**Last updated**: 2026-04-17

---

## Overview

Cognitive biases are systematic errors in thinking that arise from heuristics — mental shortcuts the brain uses to reduce cognitive load. In clinical medicine, heuristics are often useful and necessary under time pressure, but they can lead to premature or incorrect diagnoses. Understanding the specific mechanism of each bias allows both clinicians and AI systems to apply targeted corrective strategies.

The nine biases below are the most clinically relevant for diagnostic reasoning. Each section includes the **definition**, **prompting strategies** to counteract the bias (applicable when consulting an LLM or when structuring one's own thinking), and **example dialogues** demonstrating the corrective approach.

---

## 1. Anchoring Bias

**Definition**: The tendency to rely too heavily on the first piece of information encountered (the "anchor") when making decisions. In medicine, this often means the initial diagnosis or chief complaint dominates all subsequent reasoning, even when new data conflicts.

**Clinical example**: A patient presents with chest pain and a history of GERD; the clinician anchors to GERD and misses an ACS.

### Prompting Strategies
- Ask: "What is the first diagnosis I considered, and am I continuing to evaluate this case as if it were correct?"
- Explicitly list ALL findings and ask how each one fits or conflicts with the anchor diagnosis
- Generate at least two alternative diagnoses and explore the evidence for each
- Prompt the LLM: "Ignore the initial impression and reason from the raw data: what are the top three diagnoses?"
- Use framing-neutral language: "Here are the objective findings only — what does the differential look like?"

### Example Dialogue
**Physician**: "64-year-old man with known GERD, presenting with chest burning after meals. He was given a PPI but didn't improve. I think this is refractory GERD."

**LLM (corrective response)**: "Before concluding refractory GERD, let's consider what else could explain burning chest pain unresponsive to PPI. Key questions: Is there exertional component, radiation to the jaw or arm, or diaphoresis? What is the ECG? Risk factors for CAD? Esophageal spasm, peptic ulcer disease, and atypical ACS presentation should all be on the differential — particularly given his age and the lack of response to PPI."

---

## 2. Availability Heuristic

**Definition**: Estimating the likelihood of a diagnosis based on how easily a similar case comes to mind. Recent or emotionally memorable cases are overweighted; rare conditions become overdiagnosed after high-profile cases, and common presentations are underdiagnosed when the clinician has recently encountered a rare variant.

**Clinical example**: After managing a case of pulmonary embolism last week, a clinician over-orders CT-PA for all patients with dyspnea.

### Prompting Strategies
- Ask: "Is this diagnosis coming to mind because it is statistically likely, or because I recently encountered it?"
- Anchor to base rates: "What is the pre-test probability of this diagnosis in this demographic?"
- Request a Bayesian framing: "Given the prior probability and these findings, what is the posterior probability?"
- List diagnoses in order of population prevalence before considering rare alternatives
- Prompt the LLM: "Separate your estimate of probability from vividness or recency — what does the base rate data say?"

### Example Dialogue
**Physician**: "I just had a patient with dissecting aortic aneurysm, and now I'm seeing another patient with severe back pain. I'm worried about aorta."

**LLM (corrective response)**: "Aortic dissection is important to exclude, but the base rate is low (~3/100,000/year). In a patient with back pain, musculoskeletal causes account for ~85% of presentations. Key features that would meaningfully raise pre-test probability: tearing quality, maximal intensity at onset, hypertension history, pulse differential, widened mediastinum on CXR. If none are present, reframing around the most probable diagnosis is appropriate — while keeping aortic dissection on the 'must not miss' list."

---

## 3. Confirmation Bias

**Definition**: The tendency to search for, interpret, and recall information in a way that confirms one's preexisting hypothesis, while ignoring or minimizing contradictory evidence.

**Clinical example**: A clinician believes a patient has heart failure and interprets mild dyspnea, modest BNP elevation, and mild ankle edema as confirming this — without fully investigating other causes (hypoalbuminemia, CKD, hypothyroidism).

### Prompting Strategies
- Deliberately seek out disconfirming evidence: "What single finding would make this diagnosis LESS likely?"
- Ask the LLM to "steelman" the opposite hypothesis: "Argue against this diagnosis as compellingly as possible"
- Use the "Devil's advocate" prompt: "What would a skeptic say about this diagnosis?"
- Pre-mortem technique: "Imagine in 3 months this diagnosis turned out to be wrong — what did we miss?"
- Explicitly separate the evidence into "supports," "contradicts," and "neutral" columns

### Example Dialogue
**Physician**: "I'm fairly confident this is heart failure — BNP is 280, bilateral crackles, 2+ pitting edema. I'm going to start diuresis."

**LLM (corrective response)**: "Before initiating diuresis, let's challenge this diagnosis. BNP 280 can be elevated in PE, renal failure, sepsis, and atrial fibrillation — what is the creatinine and is there AF on ECG? Bilateral crackles can occur in bilateral pneumonia, ILD, or lymphangitic carcinomatosis. Is there a prior echo for comparison? What does the chest X-ray show? The pre-mortem question: if this patient has ANCA-associated glomerulonephritis with pulmonary-renal syndrome, would we be managing them differently right now?"

---

## 4. Premature Closure

**Definition**: Accepting a diagnosis before it has been fully verified — stopping the search once a plausible diagnosis is found, without considering that multiple diagnoses or a more serious condition may coexist.

**Clinical example**: A patient with pneumonia also has an incidental adrenal mass; the clinician addresses the pneumonia and does not follow up on the adrenal finding ("satisfied" by the initial diagnosis).

**Note**: Premature closure is the most common cognitive error leading to diagnostic error in published autopsy/malpractice studies.

### Prompting Strategies
- "Satisfaction of search" check: "After identifying this diagnosis, actively look for a second or third process"
- Maintain the differential until the patient improves as expected
- Ask: "Is this diagnosis sufficient to explain ALL the patient's findings, or are there unexplained elements?"
- Structured follow-up: "If I accept this diagnosis and treat, what would I expect to see — and what would trigger me to reconsider?"
- Prompt LLM: "Assume this diagnosis is correct but incomplete. What else is present?"

### Example Dialogue
**Physician**: "Patient has lobar pneumonia — started antibiotics. He's also been losing weight, but he smokes and hasn't seen a doctor in years."

**LLM (corrective response)**: "Premature closure risk here. Weight loss in a smoker with pneumonia requires that we ask: is this obstructive pneumonia distal to a lung mass? A CT chest would evaluate for post-obstructive etiology before attributing everything to community-acquired pneumonia. Additionally, has his weight loss been quantified? A 10+ lb loss over 6 months in a smoker significantly raises the pre-test probability for malignancy — this warrants a CT regardless of antibiotic response."

---

## 5. Overconfidence Bias

**Definition**: Overestimating the accuracy of one's diagnostic conclusions, particularly in the context of expertise. Experts are paradoxically prone to overconfidence because their pattern recognition is usually correct — but this can create blind spots for atypical presentations.

**Clinical example**: An experienced cardiologist confidently dismisses a patient's dyspnea as anxiety after a normal ECG — without considering that a normal ECG does not exclude ACS.

### Prompting Strategies
- Calibration check: "On a scale of 0–100%, how confident am I in this diagnosis? What would it take to move that to 50%?"
- Routine use of structured checklists even for "obvious" diagnoses
- Ask: "What is the base rate for being wrong about this diagnosis type in the literature?"
- Explicitly list the evidence you have NOT yet obtained
- LLM prompt: "What is the probability I am missing something here, and what would I be missing?"

### Example Dialogue
**Physician**: "This is clearly a panic attack — young woman, palpitations, shortness of breath, no significant history. Normal ECG. I'll reassure her."

**LLM (corrective response)**: "Panic disorder is the most likely diagnosis. However, before full closure: (1) Has hyperthyroidism been excluded with TSH? (2) Is there intermittent palpitations suggesting SVT (which can present identically)? (3) Could this be a first presentation of WPW? A normal 12-lead ECG does not exclude intermittent arrhythmia. Consider Holter monitor if symptoms recur. Documenting symptom-specific correlations with monitoring data raises the diagnostic confidence from clinical impression to objective confirmation."

---

## 6. Representativeness Heuristic

**Definition**: Diagnosing based on how closely the presentation matches the "textbook" prototype of a disease, while underweighting base rates. Leads to missing atypical presentations (e.g., ACS in women) and over-diagnosing common diseases when the presentation matches the classic description (e.g., assuming DVT is the explanation for every leg swelling with a positive D-dimer).

**Clinical example**: MI in a young woman presenting with fatigue and nausea — not fitting the "classic" male, crushing chest pain pattern — is missed.

### Prompting Strategies
- Explicitly ask: "What are atypical presentations of this disease, and could this patient have one?"
- "Does this patient LOOK like the typical patient, or do they have the typical PATHOPHYSIOLOGY?"
- Consider patient-specific risk modifiers: sex, age, comorbidities that alter presentation
- Ask: "What diagnoses would I consider if this patient were 20 years older/younger, or a different sex?"
- LLM prompt: "List the ways this presentation deviates from the classic description and explain each deviation"

### Example Dialogue
**Physician**: "48-year-old woman with jaw pain and nausea for 2 days. No chest pain. EKG is normal. I think this is GI."

**LLM (corrective response)**: "Jaw pain and nausea without chest pain is a recognized atypical presentation of ACS, particularly in women. Women with MI are more likely to present with nausea, fatigue, jaw/arm pain, or back pain — and less likely to have classic substernal chest pain. A normal ECG does not exclude NSTEMI (sensitivity ~50%). High-sensitivity troponin is essential here. The representativeness heuristic would suggest GI origin, but Bayesian updating with sex-specific risk data points toward ACS requiring urgent troponin evaluation."

---

## 7. Framing Effect

**Definition**: The way information is presented influences the diagnosis reached, independent of the actual content of the information. If a chart notes "drug-seeking behavior," subsequent clinicians may underdiagnose legitimate pain. If a patient is introduced as "a well-appearing young woman," clinicians may anchor on low acuity.

**Clinical example**: A patient with known opioid use disorder presents with severe abdominal pain and is labeled "drug-seeking"; a ruptured ectopic pregnancy is initially missed.

### Prompting Strategies
- Explicitly identify framing language in the clinical presentation before reasoning
- "De-frame" the case: "If I were given only objective data (vitals, labs, imaging) without the referral note, what would I think?"
- Ask: "Is there language in this case that is evaluative rather than factual? Remove it and re-read"
- Consider: "Would I think differently about this patient if they were a different age, sex, socioeconomic status, or substance use history?"
- LLM prompt: "Here is the clinical history with all interpretive language removed — generate a differential from the raw data only"

### Example Dialogue
**Physician**: "ER referred 'frequent flyer, opioid-dependent, chronic abdominal pain, same presentation as always.'"

**LLM (corrective response)**: "Let's set aside the framing from the ER note. Stripping to objective data: what are today's vitals? What is the character of the pain compared to prior visits? Any new findings on exam (rigidity, guarding, peritoneal signs)? Is there fever, elevated WBC, or lactate? A patient with chronic pain CAN develop an acute surgical abdomen — the prior history does not reduce the probability of a new emergent process. Would recommend evaluating this visit as a fresh case."

---

## 8. Omission Bias

**Definition**: The tendency to prefer inaction over action, even when action would produce a better expected outcome — because harm caused by action feels more culpable than equivalent harm caused by inaction. Also includes failure to recommend a test, treatment, or referral due to perceived risk of intervention.

**Clinical example**: A clinician does not start anticoagulation in a high-risk AF patient (CHA₂DS₂-VASc 4) because they are worried about bleeding — despite the stroke risk far exceeding the bleeding risk.

### Prompting Strategies
- Explicitly compare: "What is the risk of acting vs the risk of NOT acting?"
- Quantify expected outcomes: "What is the NNT for benefit vs NNH for harm?"
- Ask: "If this patient returns in 3 months with a stroke, would I have felt I did enough?"
- Force an active recommendation on both sides: "Make the case FOR treatment AND the case against — then compare"
- LLM prompt: "What are the consequences of delayed or withheld treatment? List them explicitly"

### Example Dialogue
**Physician**: "78-year-old with AF, CHA₂DS₂-VASc of 4, but I'm hesitant to start anticoagulation — she had a minor GI bleed 8 months ago."

**LLM (corrective response)**: "Let's quantify the decision. With CHA₂DS₂-VASc of 4, annual stroke risk is ~4%. Her HAS-BLED score for anticoagulation-associated bleeding — given that the prior GI bleed was 8 months ago and presumably treated — is likely 2–3, corresponding to ~2–3% annual major bleed risk. On a risk-benefit analysis, the stroke risk outweighs the bleed risk. Additionally, the source of prior GI bleed should be identified and, if correctable (e.g., peptic ulcer, treated H. pylori), anticoagulation should not be withheld. Omission of anticoagulation here carries a higher expected harm than initiation."

---

## 9. Illusion of Explanatory Depth (IOED)

**Definition**: The belief that one understands a phenomenon more deeply than one actually does. Clinicians often believe they can explain the mechanism behind a diagnosis or treatment decision until asked to do so explicitly — at which point the gap in understanding becomes apparent. IOED leads to over-reliance on surface-level pattern matching and failure to recognize when a case deviates from the familiar prototype at a mechanistic level.

**Clinical example**: A clinician prescribes a drug for a common indication without fully understanding the mechanism, leading to failure to recognize a contraindication or an opportunity for a more targeted therapy.

### Prompting Strategies
- "Feynman test": "Explain the mechanism of this diagnosis/treatment to a first-year medical student"
- "Draw the pathway": "Trace the pathophysiology from initial insult to each symptom/sign I am observing"
- Ask: "If someone asked me WHY this drug works in this condition, could I explain it mechanistically?"
- Identifying the limits: "What do I know well enough to act on, vs what am I pattern-matching on without deep understanding?"
- LLM prompt: "Walk me through the mechanistic explanation for why [treatment] works in [condition] — identify any steps I might have misunderstood"

### Example Dialogue
**Physician**: "I know that metformin is first-line for T2DM. I'm recommending it for this patient."

**LLM (corrective response)**: "Let's deepen the mechanistic reasoning. Metformin works primarily by inhibiting hepatic gluconeogenesis via AMPK activation and complex I of the mitochondrial respiratory chain — reducing fasting glucose. It also modestly improves peripheral insulin sensitivity. This mechanism explains why it is particularly effective in obese patients with high hepatic glucose output, why it doesn't cause hypoglycemia (no insulin secretagogue effect), and why it is contraindicated in AKI (lactic acidosis risk from metformin accumulation). For this patient, are there features that suggest an alternative first-line choice — e.g., cardiovascular disease (favoring SGLT2i or GLP-1 RA), CKD (check eGFR for metformin dosing), or HbA1c requiring dual therapy from the start?"

---

## Summary Table

| Bias | Core Error | Key Corrective Strategy |
|------|-----------|------------------------|
| Anchoring | Sticking with first impression | Generate alternatives from raw data, ignoring initial framing |
| Availability Heuristic | Overweighting vivid/recent cases | Anchor to base rates; use Bayesian pre-test probability |
| Confirmation Bias | Seeking confirming data | Actively seek disconfirming evidence; steelman alternatives |
| Premature Closure | Stopping diagnosis too early | Check that ALL findings are explained; satisfaction-of-search audit |
| Overconfidence | Overestimating diagnostic accuracy | Calibration checks; document what evidence is still missing |
| Representativeness | Matching to prototype, ignoring atypicals | Ask about atypical presentations; adjust for sex/age/demographics |
| Framing Effect | Presentation language influences diagnosis | Remove evaluative language; reason from objective data only |
| Omission Bias | Preferring inaction | Quantify risk of NOT acting; compare NNT vs NNH explicitly |
| IOED | Believing deep understanding where surface knowledge exists | Feynman test; trace mechanism step-by-step |

---

## Application to LLM-Assisted Diagnosis

When using an LLM as a clinical reasoning partner, these biases can either be **amplified** (if the LLM mirrors the clinician's framing) or **mitigated** (if the LLM is explicitly prompted to counteract them). Best practices:

1. **Provide raw objective data** before your clinical impression — prevents anchoring the LLM to your framing
2. **Ask for differential generation before diagnosis** — avoids confirmation bias
3. **Explicitly request devil's advocate reasoning** — "argue against my working diagnosis"
4. **Request quantitative probability estimates** — forces Bayesian rather than heuristic reasoning
5. **Ask for mechanism explanations** — surfaces IOED in both the clinician and the LLM's response

---

## Related pages
- [[diagnostic-testing]] (Bayesian reasoning, LRs, pre-test probability)
- [[chest-pain]] (anchoring and representativeness in chest pain evaluation)
- [[depression]] (confirmation bias in mood disorder diagnosis)
- [[diabetes-mellitus]] (IOED in mechanism-based prescribing)
- [[atrial-fibrillation]] (omission bias in anticoagulation decisions)
