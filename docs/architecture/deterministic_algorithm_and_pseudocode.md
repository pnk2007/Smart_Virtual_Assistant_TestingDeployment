# DETERMINISTIC ALGORITHM & PSEUDOCODE DESIGN (v2)

**Objective:** Satisfy Requirement R2 (Deterministic Capability) and Submission Pack 03 (Architecture & Design Pack) by designing a transparent, math-based scheduling core that does not rely on AI hallucinations.

**v2 scope:** This version is aligned with the *Deterministic Scheduling Core — Technical Description & Implementation Guide*. Where that PDF's two sections disagree, this document follows the **Implementation Guide** and flags the spot with an **OI-n** (open item) or **A-n** (assumption) tag. Everything tagged is collected in [Section 8](#8-open-items--assumptions).

### What Changed from v1

| Area | v1 | v2 (aligned with the PDF) |
| :--- | :--- | :--- |
| **Free time** | Full 24 h week minus fixed slots | Working windows MORNING 07:00–11:00, AFTERNOON 13:00–16:00, EVENING 17:00–21:00, minus fixed commitments **and** already-scheduled tasks |
| **Daily cap** | 6 h hard cap | 6 h (360 min) hard while time allows, soft up to 8 h (480 min) under deadline pressure |
| **Break** | 15 min after a session | Unchanged: 15 min after every scheduled task (matches the guide, see OI-1) |
| **Long tasks** | Core chunks tasks over 2 h | Tasks over 4 h are decomposed **upstream** by `TaskDecomposer` (user approves). The core receives tasks of at most 240 min (OI-9) and still splits splittable tasks over 120 min into 60–90 min study sessions |
| **Dependencies** | Not handled | Kahn topological sort with cycle detection, a ready-heap, and the rule "start not before prerequisite finish" |
| **Placement** | Pure greedy, earliest slot | Semi-greedy: anti-greedy check, user preferences, adaptive daily cap |
| **Conflict handling** | Unplaced list plus a warning | Bounded backtracking, then an overload result with shortfall Δ and options A / B / C |
| **Verification and saving** | Not specified | `verify_schedule()` gate. Nothing is written to SQLite until it returns `(True, "OK")` |
| **Return value** | List of scheduled tasks | `ScheduleResult` with status `SUCCESS`, `OVERLOAD` or `ERROR` |
| **Urgent insertion** | Not specified | `ReoptimizationEngine`: preempt tasks with `P(existing) < P(urgent)`, re-queue displaced tasks |
| **Determinism** | Implicit | Explicit tie-breaker, injected clock, rounded scores, no input mutation |
| **Weights** | Open in the PDF | Normalised I, E, U on a 0–100 scale with weights 0.35 / 0.15 / 0.50 (ADR-003, closes OI-5) |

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

**Score range:** every term lies in 0–100 and the weights sum to 1, so $0 < P(t) \le 100$; because $I(t) \ge 20$, $P(t) \ge 0.35 \times 20 = 7$ for every valid task. Any threshold compared against $P(t)$ (such as the anti-greedy threshold $x$ in Section 4) is expressed on this 0–100 scale.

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
* **Study sessions:** independently of decomposition, the solver splits any splittable task longer than 120 min into sessions of 60–90 min (labelled "Buổi i/n" since Step 6; sub-tasks are labelled "Phần i", ADR-007 D11).
* **Anti-greedy spreading:** `ANTI_GREEDY_X_PRIORITY_THRESHOLD = 55.0` is expressed on this same 0–100 scale; low-priority tasks ($P < 55$) with distant deadlines are spread across the week instead of filling the earliest slots.

### 3.1 Anti-Greedy Pre-Check on the Same Tasks

The anti-greedy rule (Section 4.3) has three conditions. Using the defaults in code, $x = 55.0$, $y = 3$ days, $z = 2$ tasks per day, conditions 1 and 2 can be checked from the table alone. Condition 3 depends on how many tasks are already on the candidate day, so it is evaluated at placement time.

| ID | $P(t)$ | Days left ($H/24$) | Cond. 1: $P(t) < 55$ | Cond. 2: days left $> 3$ | Candidate for spreading? |
| :--- | :---: | :---: | :---: | :---: | :---: |
| T1 | 78.86 | 0.42 | No | No | No |
| T2 | 55.84 | 1.50 | No | No | No |
| T3 | 43.89 | 5.00 | Yes | Yes | **Yes** (if the day has fewer than 2 tasks) |
| T4 | 32.91 | 7.00 | Yes | Yes | **Yes** (if the day has fewer than 2 tasks) |
| T5 | 17.69 | 6.25 | Yes | Yes | **Yes** (if the day has fewer than 2 tasks) |

The two near-deadline tasks (T1, T2) are packed into the earliest slots; the three tasks with distant deadlines are spread across the week. The PDF's example value $x = 2.5$ would never fire, because no valid task can score below 7 on the 0–100 scale (OI-6).

---

## 4. Scheduling Constraints & Parameters

### 4.1 Constraint Summary

| Constraint | Type | Rule |
| :--- | :--- | :--- |
| **No overlap** | Hard | A task never overlaps a fixed commitment, an already-scheduled task, or another task. |
| **Working windows** | Hard | Tasks are placed only inside MORNING 07:00–11:00, AFTERNOON 13:00–16:00 or EVENING 17:00–21:00, and never before `CurrentTime`. |
| **Deadline** | Hard | `end_time <= deadline` for every task. |
| **Dependencies (DAG)** | Hard | A task starts no earlier than the finish of each of its prerequisites. Cycles are rejected with `ERR_CYCLIC_DEPENDENCY`. |
| **Break** | Hard | A 15-minute buffer follows every scheduled task (OI-1). |
| **Daily cap** | Hard, relaxed to soft | 360 min per day while there is enough time. Raised to at most 480 min per day under deadline pressure (OI-7). |
| **Anti-greedy** | Preference | Avoids packing a day when the task is low priority, far from its deadline and the day is light. |
| **User preferences** | Preference | Chooses between otherwise valid slots (A-2). |

### 4.2 Deadline Pressure (soft-cap trigger)

The daily cap becomes soft for a task when the work still to be placed before its deadline cannot fit within the hard caps:

$$\text{RemainingWork}(t) > \text{HardCapacity}(t)$$

*   $\text{RemainingWork}(t)$: sum of `duration_minutes` of all not-yet-placed tasks whose deadline is no later than the deadline of $t$ (including $t$).
*   $\text{HardCapacity}(t)$: for each day from today to $t$'s deadline, $\max(0, \min(360 - \text{DailyUsed}[day], \text{FreeMinutes}[day]))$, summed.

This is one concrete reading of the guide's wording ("remaining unassigned tasks exceed remaining 6-hour daily caps"). The description section words it differently (OI-7).

### 4.3 Anti-Greedy Rule (temporary)

Before placing a task on a given day, the scheduler evaluates:

1. $P(t) < x$ (priority is low);
2. $\text{deadline} - \text{CurrentTime} > y$ days (deadline is far);
3. $\text{TasksOnDay}[day] < z$ (the day is light).

If **all three** hold, each working window of that day may hold **at most one** task, so three tasks become one in the morning, one in the afternoon and one in the evening. Otherwise normal earliest-slot placement applies.

| Parameter | Proposed default | Source |
| :--- | :--- | :--- |
| $x$ (priority threshold) | **55.0** | `ANTI_GREEDY_X_PRIORITY_THRESHOLD` in `scheduler.py`. The PDF's example 2.5 cannot trigger on this scale (OI-6). |
| $y$ (days to deadline) | 3 | PDF example |
| $z$ (tasks per day) | 2 | PDF example |

The rule is explicitly temporary until a formal anti-greedy score is designed.

### 4.4 Key Parameters

| Constant | Default | Description |
| :--- | :--- | :--- |
| `MAX_TASK_MINUTES` | 240 | Maximum single task duration. Longer tasks are decomposed upstream. |
| `DAILY_CAP_HARD` | 360 | Standard daily workload cap. |
| `DAILY_CAP_SOFT_CEIL` | 480 | Extended cap under deadline pressure. |
| `BREAK_MINUTES` | 15 | Buffer after every scheduled task. |
| `ANTI_GREEDY_X / Y / Z` | 55.0 / 3 / 2 | See Section 4.3. |
| `BACKTRACK_LOOKBACK` | 10 | Proposed (A-1). How many recent placements may be undone. |
| `BACKTRACK_MAX_VICTIMS` | 3 | Proposed (A-1). Maximum placements undone at once. |

---

## 5. Priority Queue & Scheduling Solver Pseudocode

The pseudocode follows the 10-step workflow of `ScheduleSolver.solve()` from the Implementation Guide. Step numbers in the comments match that workflow. The core is synchronous, makes no network or LLM calls, and does not mutate its inputs.

### 5.1 Configuration and Scoring

```python
# ============================ CONFIGURATION (minutes unless stated) ============================
MAX_TASK_MINUTES      = 240      # 4 h, enforced upstream by TaskDecomposer
DAILY_CAP_HARD        = 360      # 6 h
DAILY_CAP_SOFT_CEIL   = 480      # 8 h, only under deadline pressure
BREAK_MINUTES         = 15       # buffer after every scheduled task
WORKING_WINDOWS       = [("MORNING", 07:00, 11:00), ("AFTERNOON", 13:00, 16:00), ("EVENING", 17:00, 21:00)]
W_I, W_E, W_U         = 0.35, 0.15, 0.50   # ADR-003, sum = 1
ANTI_GREEDY_X         = 55.0     # same 0-100 scale as P(t), OI-6
ANTI_GREEDY_Y_DAYS    = 3
ANTI_GREEDY_Z_TASKS   = 2
BACKTRACK_LOOKBACK    = 10       # proposed, A-1
BACKTRACK_MAX_VICTIMS = 3        # proposed, A-1

FUNCTION Calculate_P_t(task, CurrentTime):
    I = task.importance / 5 * 100                           # 20..100
    E = Min(100, task.estimated_minutes / 240 * 100)        # 0..100
    H = HoursBetween(CurrentTime, task.deadline)            # > 0, guaranteed by validation
    U = 100 * 24 / (Max(H, 1.0) + 23)                       # 0..100, bounded
    RETURN Round(W_I * I + W_E * E + W_U * U, 6)
```

### 5.2 Main Facade: `ScheduleSolver.solve()`

```python
FUNCTION Solve(RawTasks, user_id, CurrentTime):
    # Preconditions, guaranteed by the Validation layer and TaskDecomposer:
    #   every duration <= MAX_TASK_MINUTES, every deadline > CurrentTime, ids unique.
    # The core never repairs invalid input and never mutates RawTasks.

    # 1. FETCH DEPENDENCIES
    TimeRange = (CurrentTime, Max(t.deadline FOR t IN RawTasks))
    Fixed     = RetrievalServices.get_fixed_commitments(user_id, TimeRange)   # recurring events already expanded
    Existing  = Load_Existing_Scheduled_Tasks(user_id, TimeRange)             # status SCHEDULED rows, via Retrieval
    Tasks = []
    FOR t IN RawTasks:
        IF t.duration_minutes IS None:
            t = Copy_With(t, duration_minutes = TemplateRetriever.get_estimated_duration(t.task_type))  # OI-8
        Tasks.append(t)

    # 2. BUILD SLOTS (working windows minus fixed commitments and existing tasks)
    State = Build_Slots(Fixed, Existing, CurrentTime, TimeRange)

    # 3. DAG SORTING (Kahn)
    TRY:
        Topo = DAGResolver.resolve_order(Tasks)
    CATCH CyclicDependencyException:
        RETURN ScheduleResult(status="ERROR", error_code="ERR_CYCLIC_DEPENDENCY")   # no DB write

    # 4. SCORES AND READY-HEAP
    Score = {}
    FOR t IN Tasks:
        Score[t.task_id] = Calculate_P_t(t, CurrentTime)
    Indegree   = {t.task_id: Length(t.dependencies) FOR t IN Tasks}
    Dependents = {t.task_id: [u.task_id FOR u IN Tasks IF t.task_id IN u.dependencies] FOR t IN Tasks}
    ReadyHeap  = MaxHeap()                       # key = (Score desc, task_id asc), stores task_id only
    FOR t IN Topo:                               # Topo gives a deterministic iteration order
        IF Indegree[t.task_id] == 0:
            ReadyHeap.push(t)
    # Only tasks whose prerequisites are all placed are in the heap. This merges the topological
    # order and the priority heap: priority decides among eligible tasks (OI-4).

    # 5. GREEDY (SEMI-GREEDY) SCHEDULING, with 6. BACKTRACKING only on a local conflict
    Unplaced = []
    LOOP:
        Run_Ready_Loop(State, ReadyHeap, Indegree, Dependents, Unplaced)
        IF Unplaced is empty:
            BREAK
        progress = FALSE
        FOR task IN Sort(Unplaced BY Score DESC, task_id ASC):
            (ok, NewState, _) = ResolveConflict(task, State)
            IF ok:
                State = NewState
                Unplaced.remove(task)
                Release_Dependents(task, ReadyHeap, Indegree, Dependents)
                progress = TRUE
                BREAK                            # re-run the ready loop with newly released tasks
        IF NOT progress:
            BREAK

    # 7. OVERLOAD GUARD
    Remaining = [t FOR t IN Tasks IF t.task_id NOT IN State.Placed_ids]   # unplaced + blocked dependents
    IF Remaining is NOT empty:
        Delta = SUM(t.duration_minutes FOR t IN Remaining)                # shortfall in minutes
        RETURN ScheduleResult(
            status="OVERLOAD",
            scheduled_tasks=State.Placed,        # partial plan for option B, NOT persisted (A-7)
            overload_info=OverloadPayload(
                shortfall_minutes=Delta,
                resolution_options=["OPTION_A: Move lower-priority task",
                                    "OPTION_B: Accept partial schedule",
                                    "OPTION_C: Raise daily cap limit"]))  # no DB write (OI-2)

    # 8. VERIFICATION PASS (Layer 2 ConstraintValidator)
    Candidate = Existing + State.Placed          # OI-10: each dict must carry what verify needs
    (is_valid, reason) = verify_schedule(Candidate)
    IF NOT is_valid:
        RETURN ScheduleResult(status="ERROR", error_code=None, error_reason=reason)  # OI-3, no DB write

    # 9. PERSISTENCE, only reached after (True, "OK")
    Persist_To_SQLite(State.Placed)              # tasks: status='SCHEDULED', slot_start, slot_end, dependencies

    # 10. RESPONSE
    RETURN ScheduleResult(status="SUCCESS", scheduled_tasks=State.Placed)
```

### 5.3 Placement Helpers (`IntervalScheduler`)

```python
FUNCTION Run_Ready_Loop(State, ReadyHeap, Indegree, Dependents, Unplaced):
    WHILE ReadyHeap is NOT empty:
        task = ReadyHeap.pop()                           # highest P(t), ties by task_id ascending
        candidate = Pick_Slot(task, State)
        IF candidate is None:
            Unplaced.append(task)                        # its dependents stay blocked
        ELSE:
            Commit(State, task, candidate)
            Release_Dependents(task, ReadyHeap, Indegree, Dependents)

FUNCTION Release_Dependents(task, ReadyHeap, Indegree, Dependents):
    FOR child IN Dependents[task.task_id]:
        Indegree[child] -= 1
        IF Indegree[child] == 0:
            ReadyHeap.push(child)

FUNCTION Pick_Slot(task, State):
    # Adaptive daily cap: hard unless there is deadline pressure (Section 4.2)
    Cap       = DAILY_CAP_SOFT_CEIL IF Deadline_Pressure(task, State) ELSE DAILY_CAP_HARD
    # Dependency rule: never start before every prerequisite has finished
    ReadyTime = Max(CurrentTime, Max(a.end_time FOR a IN State.Placed IF a.task_id IN task.dependencies))
    Best = None

    FOR slot IN State.FreeSlots:                         # sorted chronologically by start_time
        start = Max(slot.start_time, ReadyTime)
        end   = start + task.duration_minutes
        IF end > task.deadline:  BREAK                   # every later slot ends even later
        IF end > slot.end_time:  CONTINUE                # does not fit in this slot
        day = Date(start)
        IF State.DailyUsed[day] + task.duration_minutes > Cap:
            CONTINUE
        IF Anti_Greedy_Active(task, day, State)
           AND State.WindowCount[(day, slot.window_type)] >= 1:
            CONTINUE                                     # one task per working window

        candidate = (slot, start, end)
        IF Best is None:
            Best = candidate                             # earliest valid slot
            IF slot.window_type IN task.user_preferences:
                RETURN Best
        ELSE IF day != Date(Best.start):
            BREAK                                        # preferences never push a task to a later day (A-2)
        ELSE IF slot.window_type IN task.user_preferences:
            RETURN candidate
    RETURN Best                                          # None means a local conflict

FUNCTION Anti_Greedy_Active(task, day, State):
    RETURN Score[task.task_id] < ANTI_GREEDY_X
       AND (task.deadline - CurrentTime) > ANTI_GREEDY_Y_DAYS days
       AND State.TasksOnDay[day] < ANTI_GREEDY_Z_TASKS

FUNCTION Deadline_Pressure(task, State):
    RemainingWork = SUM(t.duration_minutes FOR t IN Tasks
                        IF t.task_id NOT IN State.Placed_ids AND t.deadline <= task.deadline)
    HardCapacity = 0
    FOR day IN Dates(CurrentTime, task.deadline):
        FreeMin = Free_Minutes(State.FreeSlots, day, until=task.deadline)
        HardCapacity += Max(0, Min(DAILY_CAP_HARD - State.DailyUsed[day], FreeMin))
    RETURN RemainingWork > HardCapacity

FUNCTION Commit(State, task, candidate):
    (slot, start, end) = candidate
    State.Placed.append({task_id: task.task_id, start_time: start, end_time: end,
                         window_type: slot.window_type})
    day = Date(start)
    State.DailyUsed[day]  += task.duration_minutes       # breaks do not count toward the cap
    State.TasksOnDay[day] += 1
    State.WindowCount[(day, slot.window_type)] += 1
    # Remove the task plus its 15-minute break; keep any free time before and after it
    Carve_Slot(State.FreeSlots, slot, start, Min(end + BREAK_MINUTES, slot.end_time))

FUNCTION Build_Slots(Fixed, Existing, CurrentTime, TimeRange):
    State = New_State()
    FOR day IN Dates(TimeRange):
        FOR (window_type, w_start, w_end) IN WORKING_WINDOWS:
            block = (Max(Combine(day, w_start), CurrentTime), Combine(day, w_end))
            IF block is empty: CONTINUE
            Busy   = Fixed + [(a.start_time, a.end_time + BREAK_MINUTES) FOR a IN Existing]
            FOR piece IN Subtract_Intervals(block, Busy):
                State.FreeSlots.append(TimeSlot(piece.start, piece.end, window_type,
                                                available_duration_minutes=Minutes(piece)))
    FOR a IN Existing:                                   # pre-existing load counts toward caps and anti-greedy
        State.DailyUsed[Date(a.start_time)]  += Minutes(a)
        State.TasksOnDay[Date(a.start_time)] += 1
        State.WindowCount[(Date(a.start_time), a.window_type)] += 1
    State.FreeSlots = Sort(State.FreeSlots BY start_time)
    RETURN State
```

### 5.4 Backtracking (`BacktrackingSolver`)

Runs only when `Pick_Slot` returns `None`. It undoes a small number of recent, non-critical placements, places the stuck task, then tries to re-place the undone ones. It never rebuilds the whole schedule (A-1).

```python
FUNCTION ResolveConflict(task, State):
    # Victims: the most recent placements, excluding
    #   - prerequisites of `task`
    #   - any task that already has a placed dependent (moving it could break DAG order)
    Recent  = LAST BACKTRACK_LOOKBACK entries of State.Placed, most recent first
    Victims = [a FOR a IN Recent
               IF a.task_id NOT IN task.dependencies
               AND NOT Has_Placed_Dependent(a.task_id, State)]

    FOR k IN 1..BACKTRACK_MAX_VICTIMS:
        FOR VictimSet IN Combinations(Victims, k):       # fixed, lexicographic order
            Trial = State.Copy()
            Remove_Placements(Trial, VictimSet)          # frees slots (with breaks), restores DailyUsed / TasksOnDay / WindowCount
            Order = [task] + Sort(tasks of VictimSet BY Score DESC, task_id ASC)
            ok = TRUE
            FOR t IN Order:
                candidate = Pick_Slot(t, Trial)
                IF candidate is None:
                    ok = FALSE
                    BREAK
                Commit(Trial, t, candidate)
            IF ok:
                RETURN (TRUE, Trial, 0)

    RETURN (FALSE, State, task.duration_minutes)         # overload state reached for this task
```

### 5.5 Urgent Insertion (`ReoptimizationEngine`)

```python
FUNCTION InsertUrgentTask(urgent, user_id, CurrentTime):
    # Reuses steps 1-2 of Solve() to load State from the existing schedule
    P_urgent = Calculate_P_t(urgent, CurrentTime)
    FOR a IN State.Placed:
        Score[a.task_id] = Calculate_P_t(Task_Of(a), CurrentTime)   # recomputed with the same clock
    Best = None

    FOR s IN Candidate_Starts(State, before=urgent.deadline):       # starts of free slots and placed tasks, chronological
        window = (Max(s, ReadyTime(urgent, State)), +urgent.duration_minutes)
        IF NOT Inside_Working_Window(window) OR Overlaps_Fixed(window, Fixed): CONTINUE
        IF window.end > urgent.deadline: CONTINUE
        Blockers = [a FOR a IN State.Placed IF Overlaps(a, window, break=BREAK_MINUTES)]
        IF ANY Score[b.task_id] >= P_urgent FOR b IN Blockers: CONTINUE   # only P(existing) < P(urgent) may be preempted
        IF ANY Has_Placed_Dependent(b.task_id, State) FOR b IN Blockers: CONTINUE
        IF NOT Cap_OK_After_Eviction(State, Blockers, urgent, window): CONTINUE
        key = (Length(Blockers), window.start)                       # fewest evictions, then earliest (A-4)
        IF Best is None OR key < Best.key:
            Best = (key, window, Blockers)

    IF Best is None:
        RETURN OVERLOAD result with Delta = urgent.duration_minutes  # nothing can be preempted (A-4)

    Evict(State, Best.Blockers)                                      # preempt lower-priority tasks
    Commit(State, urgent, Best.window)                               # urgent task takes the freed slot
    Displaced = tasks of Best.Blockers
    FOR t IN Displaced:                                              # re-queue via IntervalScheduler
        Mark_Unplaced_And_Block_Dependents(t)
        IF all prerequisites of t are placed: ReadyHeap.push(t)
    # Continue Solve() from step 5: ready loop, backtracking, overload guard,
    # verify_schedule, persistence. The same verification gate applies.
```

---

## 6. Complexity Analysis

Let $N$ be the number of tasks, $E$ the number of dependency edges, $M$ the number of free slots, $U$ the number of tasks that hit a local conflict, and $k$, $L$ the backtracking limits ($k = 3$, $L = 10$).

*   **Time Complexity:**
    *   Kahn's sort: $\mathcal{O}(N + E)$. Scoring: $\mathcal{O}(N)$.
    *   Ready-heap pushes and pops over all $N$ tasks: $\mathcal{O}(N \log N)$.
    *   Placement: each task scans the slot list once, and `Deadline_Pressure` adds $\mathcal{O}(M)$ per task, giving $\mathcal{O}(N \times M)$. Anti-greedy and cap checks use dictionary lookups, so they are $\mathcal{O}(1)$ per slot.
    *   Backtracking, per conflicting task: at most $\binom{L}{1} + \binom{L}{2} + \binom{L}{3} = 10 + 45 + 120 = 175$ trials, each re-placing up to $k + 1 = 4$ tasks at $\mathcal{O}(M)$ plus an $\mathcal{O}(N + M)$ state copy. This is a constant factor, so the total is $\mathcal{O}(U \times (N + M))$.
    *   Verification: sort by start time and sweep for overlaps, $\mathcal{O}(N \log N)$. Deadline, DAG and cap checks are linear.
    *   Total: $\mathcal{O}(N \log N + E + N \times M + U \times (N + M))$. For a typical student's weekly workload ($N \le 50$, $M \le 100$) this is small enough to run interactively. Confirm the actual running time with a benchmark in the test suite.
*   **Space Complexity:**
    *   $\mathcal{O}(N + E + M)$ for the ready-heap, dependency maps, slot list and schedule state. Backtracking holds at most one extra state copy at a time.

---

## 7. Determinism Checklist

*   **Injected clock:** `CurrentTime` is a parameter. The core never reads the system clock.
*   **Stable ordering:** the heap key is `(-P(t), task_id)`, and the heap stores only `task_id`, because `Task` objects are not comparable and equal scores would otherwise raise an error in `heapq`. Free slots, victim combinations and unplaced tasks are always iterated in a fixed order.
*   **Rounded scores:** `P(t)` is rounded to 6 decimals before comparison.
*   **No hidden state:** same validated input plus same database state gives the same schedule.
*   **No mutation of inputs:** scores live in a separate map, durations are filled in on copies, and backtracking works on state copies.
*   **No external calls:** no LLM, network or async calls inside `DAGResolver`, `PriorityScorer`, `IntervalScheduler` or `BacktrackingSolver`.
*   **Write-after-verify:** the database is touched only after `verify_schedule()` returns `(True, "OK")`.

---

## 8. Open Items & Assumptions

*Item IDs OI-1 to OI-8 match the architecture document (v2). OI-9 and OI-10 are new here. Where the PDF's two sections disagree, this document follows the Implementation Guide.*

### 8.1 Open items touched by this document

| ID | Topic | Status in this document |
| :--- | :--- | :--- |
| **OI-1** | Break rule wording | Follows the guide: 15 min after every scheduled task. |
| **OI-2** | Option B (partial schedule) vs "no DB write on overload" | Overload returns without writing. The partial plan is returned in `scheduled_tasks` (A-7), but who saves it after the user picks B is still unspecified. |
| **OI-3** | No error code for a failed verification | `error_code=None` plus `error_reason`. The guide's rule to use only the three defined codes cannot cover this case. |
| **OI-4** | How the heap and topological order combine | **Proposed:** a ready-heap. Only tasks whose prerequisites are placed are eligible, and priority decides among them. Tie-break by `task_id`. |
| **OI-5** | Priority formula terms and weights | **Closed (ADR-003):** normalised I, E, U with weights 0.35 / 0.15 / 0.50 (Sections 1–2). `urgency_weight` and `difficulty_factor` are unused. |
| **OI-6** | Anti-greedy x, y, z | **In code:** x = 55.0, y = 3 days, z = 2 tasks. The PDF example x = 2.5 can never trigger because P(t) is always at least 7. |
| **OI-7** | Soft daily cap | **Proposed:** pressure means RemainingWork exceeds HardCapacity (Section 4.2). Overload is declared only after the 8 h ceiling is already in use, so option C must mean raising the ceiling **above** 8 h (assumed, needs confirmation). |
| **OI-8** | Input and output schema | The `Task` model has no `task_type`, which `get_estimated_duration(task_type)` needs. The JSON schema is still to be confirmed with the parser-contract owners. |

### 8.2 New open items

| ID | Topic | Detail |
| :--- | :--- | :--- |
| **OI-9** | Task chunking | v1 split tasks over 2 h inside the scheduler. The PDF decomposes tasks over 4 h upstream, so in-core chunking was removed. If the team wants 2-hour sessions, change `MAX_TASK_MINUTES` and the upstream decomposer instead. |
| **OI-10** | `verify_schedule` interface | `verify_schedule(candidate_schedule: list[dict])` receives only assignments, but it must check deadlines, dependencies and fixed commitments. Either each dict carries `deadline` and `dependencies` and the validator loads fixed commitments itself, or the signature needs more inputs. |

### 8.3 Design decisions added beyond the PDF

| ID | Decision | Rationale |
| :--- | :--- | :--- |
| **A-1** | Backtracking undoes at most 3 of the last 10 placements, never prerequisites or tasks that have placed dependents. | Keeps backtracking local, bounded and DAG-safe. |
| **A-2** | Preferences apply only among valid slots on the earliest valid day. | Keeps "earliest slot" meaningful while honouring preferences. |
| **A-3** | Shortfall Δ is the sum of durations of every task left unplaced, including dependents blocked by an unplaced prerequisite. | Matches "total un-schedulable duration". |
| **A-4** | Urgent insertion picks the window with the fewest evictions, then the earliest start. If nothing can be preempted, it returns `OVERLOAD` with Δ equal to the urgent task's duration. | Deterministic and minimally disruptive. |
| **A-5** | Slots start no earlier than `CurrentTime`, and recurring commitments are expanded by Retrieval Services for the requested time range. | Prevents scheduling in the past and keeps the core free of recurrence logic. |
| **A-6** | Scores are computed once per solve with the injected clock. For urgent insertion, existing tasks are re-scored with the same clock. | Makes comparisons consistent. |
| **A-7** | On `OVERLOAD`, the partial plan is returned in `scheduled_tasks` but never persisted. | Lets option B reuse the plan without recomputing it. |