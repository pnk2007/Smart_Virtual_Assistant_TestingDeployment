***VIETNAMESE VERSION:***

1. Target user and paint point:

+ Target user: Sinh viên đại học năm 1–3 ngành Công nghệ thông tin (có lịch học lý thuyết/thực hành cố định tại trường, nhiều bài lab, đồ án nhóm và kỳ thi).

+ Paint point: Sinh viên có thời gian rảnh bị phân mảnh (xen kẽ giữa các ca học), thường nhận yêu cầu công việc dưới dạng ngôn ngữ tự nhiên lộn xộn và hay ước lượng sai thời gian làm bài, dẫn đến trễ hạn (deadline overload) hoặc trùng lịch đi làm thêm, vui chơi giải trí

2. Trừu tượng hóa:

+ Không gian thời gian (Time Representation): Một tuần làm việc được rời rạc hóa thành các khung giờ (Time Slots), mỗi slot dài 30 hoặc 60 phút.

+ Tập lịch cố định ($F$ – Fixed Commitments): Các khung giờ không thể dịch chuyển (lịch học trên trường, lịch sinh hoạt cố định). 

+ Tập công việc cần xếp ($T$ – Tasks): Mỗi công việc $t_i \in T$ được biểu diễn bởi bộ thuộc tính:
    + id, title (Tên công việc)
    + duration ($d_i$): Thời lượng ước tính cần để hoàn thành (tính bằng giờ/phút)
    + deadline ($dl_i$): Thời điểm hạn chót phải hoàn thành
    + priority_level ($p_i \in \{1..5\}$): Độ quan trọng do người dùng hoặc hệ thống gán   
    + dependencies ($dep_i$): Danh sách các id công việc phải làm xong trước $t_i$   
    + is_splittable (Boolean): Công việc có thể chia nhỏ thành nhiều buổi làm hay phải làm liền một mạch.

3. Các Ràng buộc & Sự Đánh đổi Kỹ thuật (Constraints & Explicit Trade-offs):

+ Ràng buộc cứng (Hard Constraints – Bắt buộc thỏa mãn 100%):
    + Không có công việc nào được xếp đè lên Tập lịch cố định ($F$) hoặc đè lên nhau.
    + Công việc $t_i$ chỉ được xếp sau khi mọi công việc trong $dep_i$ đã hoàn thành.
    + Thời điểm kết thúc của $t_i$ phải $\le dl_i$ (nếu không thể thỏa mãn, hệ thống phải phát cảnh báo quá tải thay vì tự ý xếp lố giờ).
    + Tổng số giờ học/làm việc tự xếp trong 1 ngày không vượt quá ngưỡng tối đa (ví dụ: $\le 6$ giờ/ngày) để tránh kiệt sức.
+ Ràng buộc mềm (Soft Constraints – Tối ưu hóa hết mức có thể):
    + Ưu tiên xếp các việc có điểm ưu tiên (Priority Score) cao vào các khung giờ sớm trong tuần.
    + Hạn chế cắt vụn một công việc thành các mảnh nhỏ hơn 1 tiếng.
+ Sự đánh đổi (Explicit Trade-offs) cần ghi vào báo cáo:Đánh đổi 1 (AI vs. Thuật toán): 
    + Dùng LLM để hiểu câu nói tự nhiên giúp trải nghiệm người dùng linh hoạt nhưng có độ trễ (latency) và nguy cơ trích xuất sai; do đó nhóm đánh đổi bằng cách chỉ dùng LLM ở tầng hiểu đầu vào, còn tầng xếp lịch dùng thuật toán tất định 100% để đảm bảo tốc độ và độ chính xác tuyệt đối[cite: 1, 2].
    + Đánh đổi 2 (Greedy vs. Backtracking): Thuật toán Tham lam (Greedy) chạy cực nhanh ($O(N \log N)$) nhưng đôi khi không tìm được cách nhét vừa lịch khi tuần đó gần kín; nhóm chấp nhận dùng Greedy làm mặc định và chỉ kích hoạt Quay lui (Backtracking) khi lịch bị xung đột cục bộ.

4. Bộ 12 Ca Sử dụng Đại diện (12 Representative Use Cases):

- Yêu cầu của R1 là từ 8–12 Use Cases. Viết chi tiết 2 Use Cases theo đúng chuẩn: Đầu vào (Input) $\rightarrow$ Luồng xử lý qua các tầng (Pipeline Flow) $\rightarrow$ Đầu ra kỳ vọng (Expected Output).

- 12 Use Cases được chia đều vào 6 nhóm tính năng để ai cũng nắm được kiến trúc hệ thống:

+ Cặp Use Case 1 & 2 (Luồng chuẩn – Direct Scheduling):
    + UC1: Thêm 1 công việc đơn lẻ có đủ thông tin bằng ngôn ngữ tự nhiên (ví dụ: "Làm bài tập Giải tích 2 tiếng trước tối thứ Tư, ưu tiên cao").
    + UC2: Thêm nhiều công việc cùng lúc trong một câu nhập và tự động sắp xếp vào các khung giờ trống trong tuần.
+ Cặp Use Case 3 & 4 (Luồng Truy xuất Kho mẫu – Retrieval R3):
    + UC3: Người dùng nhập công việc quen thuộc nhưng thiếu thời lượng ("Ôn thi giữa kỳ OOP trước thứ Sáu"); hệ thống tra cứu Kho mẫu (Knowledge Base) để lấy thời lượng chuẩn kèm nguồn gốc (provenance) và gợi ý cho người dùng.
    + UC4: Người dùng tra cứu lại lịch trình và danh sách các công việc sắp tới theo mức độ khẩn cấp hoặc theo môn học.
+ Cặp Use Case 5 & 6 (Luồng AI Phân rã & Hỏi lại – AI R4 & Clarification R5):
    + UC5: Người dùng nhập một mục tiêu quá lớn ("Hoàn thành báo cáo đồ án Tư duy máy tính 12 tiếng trước Chủ nhật"); hệ thống định tuyến sang AI để chia nhỏ thành 4 đầu việc con trước khi xếp lịch.
    + UC6: Người dùng nhập câu quá mơ hồ thiếu cả hạn chót lẫn thời lượng ("Nhớ nhắc mình làm bài lab nhé"); hệ thống kích hoạt luồng hỏi lại (Clarification) để thu thập đủ thông tin.
+ Cặp Use Case 7 & 8 (Luồng Ràng buộc Phụ thuộc & Tối ưu lại lịch – DSA R2):
    + UC7: Xếp lịch cho chuỗi công việc có thứ tự phụ thuộc (DAG) (ví dụ: "Thiết kế Database (2h)" $\rightarrow$ "Viết code Backend (4h)" $\rightarrow$ "Kiểm thử tích hợp (2h)").
    + UC8: Khi người dùng báo bận đột xuất hoặc chèn một việc khẩn cấp (Urgent task), hệ thống tự động tính toán và đẩy các việc ưu tiên thấp hơn sang khung giờ trống khác.
+ Cặp Use Case 9 & 10 (Luồng Xử lý Xung đột & Quá tải – Verification):
    + UC9: Phát hiện tình trạng quá tải (tổng thời gian việc cần làm = 15h nhưng quỹ giờ trống trước deadline chỉ còn 8h); hệ thống từ chối xếp bừa và đưa ra 2 phương án xử lý (giãn deadline hoặc giảm thời lượng).
    + UC10: Phát hiện lỗi logic trong yêu cầu của người dùng (ví dụ: deadline ở quá khứ, hoặc phụ thuộc vòng tròn $A \rightarrow B \rightarrow A$) và báo lỗi rõ ràng.
+ Cặp Use Case 11 & 12 (Luồng Dự phòng & Phòng vệ An toàn – Fallback & Safety R7):
    + UC11: Khi mất kết nối API AI hoặc quá thời gian chờ (Timeout), hệ thống tự động chuyển sang chế độ nhập bằng Biểu mẫu cấu trúc (Fallback UI Form) hoặc phân tích từ khóa cơ bản.
    + UC12: Người dùng nhập câu hỏi ngoài phạm vi ("Viết cho tôi bài thơ") hoặc cố tình tấn công tiêm nhiễm câu lệnh (Prompt Injection); hệ thống nhận diện và từ chối lịch sự.

5. Những gì Hệ thống Không làm (Explicit Non-Goals):
+ Không làm hệ thống quản lý dự án đa phòng ban cho doanh nghiệp.
+ Không tự động gửi email, nhắn tin hay can thiệp vào cổng thông tin đào tạo của trường.
+ Không đóng vai trò chatbot trò chuyện tâm lý hay giải bài tập hộ sinh viên.

6. Tiêu chí Đánh giá Thành công Đo lường được (Measurable Success Criteria):
+ Độ chính xác ràng buộc cứng (Hard Constraint Satisfaction): 100% lịch được tạo ra không bị trùng với lịch cố định và không vi phạm thứ tự phụ thuộc DAG.
+ Độ chính xác bóc tách thông tin (Entity Extraction Accuracy): Đạt $\ge 85\%$ trường thông tin (title, duration, deadline, priority) được trích xuất đúng trên bộ 50 ca kiểm thử.
+ Tỷ lệ xử lý an toàn & dự phòng (Fallback & Guardrail Reliability): 100% các ca lỗi API hoặc tấn công Prompt Injection trong bộ test được bắt gọn mà không làm sập chương trình (crash).

7. Mẫu (Template) Viết Use Case theo Tư duy Máy tính:
- Cả 6 người viết 12 Use Cases đồng nhất một định dạng (bám sát chuỗi 7 bước REQUEST → UNDERSTAND → ROUTE → RETRIEVE / COMPUTE → REASON → VERIFY → RESPOND / ACT của đề bài):

### Use Case [Số thứ tự]: [Tên Use Case]
* **Yêu cầu liên quan:** [Ví dụ: R2, R4, R5]
* **Tình huống (Scenario):** [Mô tả ngắn gọn ngữ cảnh của sinh viên]
* **1. REQUEST (Đầu vào từ người dùng):**
  > "[Câu lệnh mẫu người dùng nhập vào, ví dụ: 'Mình cần làm xong bài lab DSA khoảng 3 tiếng trước 23h thứ Năm tuần này, bài này quan trọng lắm']"
* **2. UNDERSTAND (Bóc tách thông tin):**
  * Intent: `ADD_TASK`
  * Entities trích xuất: `title="Làm bài lab DSA"`, `duration=180m`, `deadline="Thu 23:00"`, `priority="HIGH"`, `missing_fields=[]`
* **3. ROUTE (Quyết định điều phối):**
  * Kiểm tra thấy đủ các trường bắt buộc (`title`, `duration`, `deadline`) và `duration <= 4h` -> Định tuyến thẳng tới **Bộ giải Lập lịch Tất định (Deterministic Scheduler - R2)**.
* **4. RETRIEVE / COMPUTE (Truy xuất & Tính toán):**
  * Truy xuất lịch cố định và các slot trống từ SQLite trước `Thu 23:00`.
  * Tính điểm ưu tiên `PriorityScore` và đưa vào `Max-Heap`.
* **5. REASON (Xếp lịch / Suy luận):**
  * Thuật toán Greedy chọn khung giờ trống phù hợp nhất (ví dụ: `Wed 14:00 - 17:00`).
* **6. VERIFY (Kiểm tra ràng buộc):**
  * Kiểm tra không trùng lịch học cố định (Pass), kết thúc trước `Thu 23:00` (Pass), tổng giờ học ngày thứ Tư <= 6h (Pass).
* **7. RESPOND / ACT (Phản hồi & Cập nhật UI):**
  * Lưu vào SQLite và hiển thị khối công việc `Làm bài lab DSA (Thứ Tư, 14:00 - 17:00)` lên Bảng Lịch Web kèm thông báo xác nhận.