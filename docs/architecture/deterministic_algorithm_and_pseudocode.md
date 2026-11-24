# DETERMINISTIC ALGORITHM & PSEUDOCODE DESIGN 

**Objective:** Satisfy Requirement R2 (Deterministic Capability) and Submission Pack 03 (Architecture & Design Pack) by designing a transparent, math-based scheduling core that does not rely on AI hallucinations.

---

## 1. Priority Scoring Mathematical Formula $P(t)$

> **Source of truth:** `PriorityScorer.compute_score()` in `src/capabilities/scheduler.py`.
> The numbers in Section 3 are pinned by `tests/test_priority_score.py`; if the code changes, that test fails and this section must be updated. Decision record: `docs/adr/ADR-003-contract-alignment.md`.

To ensure transparency, repeatability, and unit-testability, the system converts three task attributes into a single scalar score $P(t)$. Each attribute is first **normalised to the range $[0, 100]$**, then the three normalised terms are combined with weights that sum to 1:

$$P(t) = w_I \cdot I(t) + w_E \cdot E(t) + w_U \cdot U(t), \qquad w_I + w_E + w_U = 1$$

**Normalised terms:**

| Term | Meaning | Formula | Range |
| :--- | :--- | :--- | :--- |
| $I(t)$ | Importance | $\dfrac{\text{importance}}{5} \times 100$, importance $\in \{1,\dots,5\}$ | 20 – 100 |
| $E(t)$ | Effort (duration) | $\min\left(100,\ \dfrac{\text{minutes}}{240} \times 100\right)$ | 0 – 100 |
| $U(t)$ | Urgency (deadline proximity) | $100 \times \dfrac{24}{\max(H, 1) + 23}$, $H$ = hours until deadline | 0 – 100 |

**Importance scale** (benchmark labels → `TaskItem.importance`): `LOW` = 2, `MEDIUM` = 3 (default), `HIGH` = 4, `CRITICAL` = 5; 1 is reserved for "optional / whenever".

**Why the urgency curve is $24 / (H + 23)$:**
* $H \le 1$ h → $U = 100$ (maximum; the $\max(H, 1)$ clamp also prevents division by zero).
* $H = 25$ h (about one day) → $U = 50$: urgency halves after roughly one day.
* $H = 168$ h (one week) → $U \approx 12.6$: distant deadlines still count a little.
* The curve is smooth and **bounded**, unlike $1/H$, which grows without limit as the deadline approaches.

---

## 2. Weight Configuration & Justification

| Weight | Value | Role |
| :--- | :---: | :--- |
| $w_U$ (urgency) | **0.50** | Deadlines are the main driver of what a student must do next. |
| $w_I$ (importance) | **0.35** | Importance must still matter when deadlines are close. |
| $w_E$ (effort) | **0.15** | Tie-breaker: longer tasks are started slightly earlier so they can claim large free blocks and do not get squeezed against the deadline. |

**Key design property — no single factor can dominate.** Because every term is capped at 100, the urgency term contributes at most $0.50 \times 100 = 50$ points. A `LOW` task (2 h of work) due in 2 hours therefore scores **69.50**, which is still below a `CRITICAL` task (2 h of work) due in 10 hours (**78.86**). With an unbounded urgency term (e.g. $300/H$, considered in an earlier draft), the low-importance task would have overtaken the critical one purely because of urgency (179 vs 95 points). This property is checked by `test_each_term_is_capped_so_urgency_cannot_dominate`.

**Trade-off accepted:** the normalised formula is slightly harder to compute by hand than a plain weighted sum, so Section 3 gives a fully worked example.

---

## 3. Manual Verification Benchmark

Reference time: **Monday 2026-10-26, 08:00**. Weights $w_I = 0.35$, $w_E = 0.15$, $w_U = 0.50$.

| ID | Task | Importance | $H$ (h) | Minutes | $I(t)$ | $E(t)$ | $U(t)$ | $P(t) = 0.35I + 0.15E + 0.50U$ | Heap order |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| T1 | Urgent Calculus quiz | 5 | 10 | 120 | 100 | 50.0 | 72.73 | 35.00 + 7.50 + 36.36 = **78.86** | #1 |
| T2 | DSA lab submission | 4 | 36 | 120 | 80 | 50.0 | 40.68 | 28.00 + 7.50 + 20.34 = **55.84** | #2 |
| T3 | CT project report | 4 | 120 | 120 | 80 | 50.0 | 16.78 | 28.00 + 7.50 + 8.39 = **43.89** | #3 |
| T4 | Microeconomics homework | 3 | 168 | 90 | 60 | 37.5 | 12.57 | 21.00 + 5.63 + 6.28 = **32.91** | #4 |
| T5 | Read Networking slides | 1 | 150 | 60 | 20 | 25.0 | 13.87 | 7.00 + 3.75 + 6.94 = **17.69** | #5 |

**Worked example (T1):** $I = 5/5 \times 100 = 100$; $E = 120/240 \times 100 = 50$; $U = 100 \times 24/(10 + 23) = 72.73$; $P = 0.35 \times 100 + 0.15 \times 50 + 0.50 \times 72.73 = 78.86$.

**Conclusion:** The urgent quiz (T1) is extracted first; the long-term project (T3) still ranks above routine homework (T4) because of its higher importance, and optional reading (T5) comes last.

**Related thresholds:**
* **Decomposition (FM05):** a task is sent to the decomposer only if `estimated_minutes > 240` (strictly greater). It is split into 2–5 sub-tasks of at most 240 min each, linked by a linear dependency chain.
* **Study sessions:** independently of decomposition, the solver splits any splittable task longer than 120 min into sessions of 60–90 min (labelled "Session i/n").
* **Anti-greedy spreading:** `ANTI_GREEDY_X_PRIORITY_THRESHOLD = 55.0` is expressed on this same 0–100 scale; low-priority tasks ($P < 55$) with distant deadlines are spread across the week instead of filling the earliest slots.

---

## 4. Priority Queue & Scheduling Solver Pseudocode

The following pseudocode outlines the `Greedy Interval Scheduler` coupled with a Priority Queue.

```python
FUNCTION ScheduleTasks(RawTaskList, FixedSlots, CurrentTime):
    # Configuration Constants
    MAX_DAILY_HOURS = 6.0
    BUFFER_HOURS = 0.25      # 15 minutes break between sessions
    MAX_CHUNK_HOURS = 2.0    # Chunk tasks longer than 2 hours

    # 1. Extract all available free time blocks in the week
    FreeSlots = Subtract_Intervals(Full_24H_Week, FixedSlots)
    DailyUsed = [0, 0, 0, 0, 0, 0, 0] # Track study hours per day
    
    # 2. Process oversized tasks (Chunking strategy)
    ChunkedTasks = []
    FOR task IN RawTaskList:
        IF task.duration > MAX_CHUNK_HOURS AND task.is_splittable:
            ChunkedTasks.extend(Split_Task_Into_Chunks(task, MAX_CHUNK_HOURS))
        ELSE:
            ChunkedTasks.append(task)
            
    # 3. Calculate Priority Scores and populate Max-Heap
    PriorityQueue = MaxHeap()
    FOR task IN ChunkedTasks:
        task.priority_score = Calculate_P_t(task, CurrentTime)
        PriorityQueue.push(task)

    ScheduledTasks = []
    UnscheduledTasks = []

    # 4. Begin Scheduling (Greedy Placement)
    WHILE PriorityQueue is NOT EMPTY:
        current_task = PriorityQueue.pop()
        is_scheduled = FALSE
        
        # 5. Scan available free slots chronologically
        FOR slot IN FreeSlots:
            day = GetDay(slot.start_time)
            candidate_end_time = slot.start_time + current_task.duration
            
            # 6. Validate 3 HARD CONSTRAINTS
            IF candidate_end_time <= current_task.deadline AND
               slot.duration >= current_task.duration AND
               DailyUsed[day] + current_task.duration <= MAX_DAILY_HOURS:
               
                # All constraints met -> Allocate Time Slot
                ScheduledTasks.append({
                    task: current_task,
                    start: slot.start_time,
                    end: candidate_end_time
                })
                
                # State Updates
                DailyUsed[day] += current_task.duration
                Update_And_Shrink_Slot(FreeSlots, slot, current_task.duration + BUFFER_HOURS)
                
                is_scheduled = TRUE
                BREAK # Move to the next task in the queue

        # 7. Handle Overload (If no valid slot exists before deadline)
        IF NOT is_scheduled:
            UnscheduledTasks.append(current_task)

    # Trigger Safety Escalation (R7) if tasks failed to schedule
    IF UnscheduledTasks has items:
        Trigger_Overload_Warning(UnscheduledTasks)

    RETURN ScheduledTasks
```

---

## 5. Complexity Analysis

*   **Time Complexity:**
    *   Chunking and pushing $N$ elements into the Max-Heap takes $\mathcal{O}(N \log N)$.
    *   The `WHILE` loop popping $N$ elements ($\mathcal{O}(N \log N)$), combined with a linear scan over $M$ free slots: $\mathcal{O}(N \times M)$.
    *   Total Time Complexity: $\mathcal{O}(N \log N + N \times M)$. For a typical student's weekly workload ($N \le 50, M \le 100$), execution takes less than 1 millisecond.
*   **Space Complexity:**
    *   $\mathcal{O}(N + M)$ auxiliary space to store the Max-Heap structure and the FreeSlots array in memory.