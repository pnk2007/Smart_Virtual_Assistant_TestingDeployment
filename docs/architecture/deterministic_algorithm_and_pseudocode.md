# DETERMINISTIC ALGORITHM & PSEUDOCODE DESIGN 

**Objective:** Satisfy Requirement R2 (Deterministic Capability) and Submission Pack 03 (Architecture & Design Pack) by designing a transparent, math-based scheduling core that does not rely on AI hallucinations.

---

## 1. Priority Scoring Mathematical Formula $P(t)$

To ensure transparency, repeatability, and unit-testability, the system uses a deterministic mathematical formula to convert three task attributes into a single scalar float score $P(t)$:

**Official Formula:**
$$P(t) = (w_1 \times I(t)) + \left(w_2 \times \frac{1.0}{\max(H(t), 1.0)}\right) + (w_3 \times D(t))$$

**Input Variable Definitions:**
*   **$I(t) \in \{1, 2, 3, 4, 5\}$ (Importance):** Priority level assigned by the user or defaulted by the system:
    *   1: Very Low
    *   2: Low
    *   3: Medium
    *   4: High
    *   5: Critical / Urgent
*   **$H(t) = Deadline(t) - CurrentTime$ (Urgency):** The remaining hours from the current time to the task's deadline. The $\max(H(t), 1.0)$ function in the denominator guarantees no division-by-zero errors (tasks with $H(t) \le 0$ are blocked at the Validation layer).
*   **$D(t) > 0$ (Effort / Duration):** The required duration (in hours) of the current working session to complete the task (or sub-task chunk $\le 2$ hours).

---

## 2. Weight Configuration & Justification ($w_1, w_2, w_3$)

The system sets the default weights as follows:
*   $w_1 = 12.0$ (Importance Weight)
*   $w_2 = 300.0$ (Urgency / Deadline Weight)
*   $w_3 = 2.5$ (Duration / Effort Weight)

**Technical Justification:**
*   **Why is $w_2 = 300.0$ the largest?**
    The quantity $1 / H(t)$ is an inversely proportional function that decreases rapidly when the deadline is far away. Setting $w_2 = 300.0$ creates a non-linear acceleration effect as the deadline approaches:
    *   Far deadline ($H(t) = 120$ hrs $\approx$ 5 days): Urgency score is only $300 / 120 = 2.5$ points.
    *   Approaching deadline ($H(t) = 10$ hrs): Urgency score jumps to $300 / 10 = 30.0$ points.
    *   Critical deadline ($H(t) = 4$ hrs): Urgency score reaches $300 / 4 = 75.0$ points, immediately pushing the task to the top of the Max-Heap.
*   **Why is $w_1 = 12.0$?**
    With a 1-5 scale, importance contributes evenly from 12.0 to 60.0 points. A 12-point gap ensures that between two tasks with identical deadlines, the one with higher importance is unequivocally prioritized.
*   **Why is $w_3 = 2.5$?**
    When two tasks share the same importance and deadline, the heavier one ($D(t)$ is larger) gets a slight bonus to secure large free slots first, preventing schedule fragmentation.

---

## 3. Manual Verification Benchmark

Assume the current time is Monday, 08:00 AM. Let's evaluate $P(t)$ on 5 representative student tasks:

| ID | Task Title | Importance $I(t)$ | Hours Left $H(t)$ | Duration $D(t)$ | $P(t)$ Calculation | Total $P(t)$ | Heap Order |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: | :---: |
| T1 | Urgent Calculus Quiz | 5 | 10 | 2.0 | $12 \times 5 + 300/10 + 2.5 \times 2.0$ | **95.00** | #1 |
| T2 | DSA Lab Submission | 4 | 36 | 2.0 | $12 \times 4 + 300/36 + 2.5 \times 2.0$ | **61.33** | #2 |
| T3 | CT Project Report | 4 | 120 | 2.0 | $12 \times 4 + 300/120 + 2.5 \times 2.0$ | **55.50** | #3 |
| T4 | Microeconomics HW | 3 | 168 | 1.5 | $12 \times 3 + 300/168 + 2.5 \times 1.5$ | **41.54** | #4 |
| T5 | Read Networking Slides | 1 | 150 | 1.0 | $12 \times 1 + 300/150 + 2.5 \times 1.0$ | **16.50** | #5 |

**Conclusion:** The urgent quiz (T1) safely preempts standard homework (T4). Long-term important projects (T3) rank correctly above optional reading (T5).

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