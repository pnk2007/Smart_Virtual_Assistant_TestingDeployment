# smart-virtual-assistant
A modular, smart personal assistant built to optimize focus, manage schedules, and boost daily efficiency. 🧠

# LLM Decomposer Setup & Testing Guide

This guide provides step-by-step instructions to set up your Python environment, install required dependencies, configure your API key, and run the LLM Decomposer module on both **Linux (Ubuntu/WSL)** and **Windows**.

---

## 1. Prerequisites

Before starting, ensure you have the following:
* **Python 3.10+** installed on your system.
* A **Google Gemini API Key** (from [Google AI Studio](https://aistudio.google.com/)).

---

## 2. Environment Variable Setup (`.env`)

In the root folder of your project (`smart-virtual-assistant/`), create or open the `.env` file and add your Gemini API key:

```env
GEMINI_API_KEY=your_actual_api_key_here
```

*(Make sure `.env` is listed in your `.gitignore` so your API key is never uploaded to GitHub).*

---

## 3. Setup & Run on Linux (Ubuntu / Debian / WSL)

Modern Linux distributions block installing Python packages globally to protect the system Python environment. The cleanest way to run the project is using a **Virtual Environment (`venv`)**.

### Step 1: Open the terminal in your project root
Make sure your terminal is inside the `smart-virtual-assistant` directory.

### Step 2: Install system Python venv and pip packages
Run this once to make sure Ubuntu has the virtual environment tools installed:
```bash
sudo apt update && sudo apt install -y python3-venv python3-pip
```

### Step 3: Create and activate the virtual environment
```bash
# Create a virtual environment folder named 'venv'
python3 -m venv venv

# Activate the virtual environment
source venv/bin/activate
```
*(Once activated, you will see `(venv)` appear at the beginning of your terminal prompt).*

### Step 4: Install the required Python libraries
```bash
pip install pydantic python-dotenv google-genai
```
*(Alternatively, if your project has a `requirements.txt` file, you can run `pip install -r requirements.txt`).*

### Step 5: Run and test the LLM Decomposer
Run the module from the project root using the `-m` flag so Python resolves package imports properly:
```bash
python3 -m src.capabilities.llm_decomposer
```

### Step 6: Deactivate when finished (Optional)
When you are done working, you can exit the virtual environment by running:
```bash
deactivate
```

---

## 4. Setup & Run on Windows (PowerShell or Command Prompt)

### Step 1: Open terminal in your project root
Open **PowerShell** or **Command Prompt (CMD)** inside the `smart-virtual-assistant` folder (or open the integrated terminal in VS Code).

### Step 2: Create a virtual environment
```powershell
python -m venv venv
```

### Step 3: Activate the virtual environment

* **If using PowerShell:**
  ```powershell
  .\venv\Scripts\Activate.ps1
  ```
  > **Note:** If PowerShell gives an "execution of scripts is disabled on this system" error, run this command first and then try activating again:
  > ```powershell
  > Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
  > ```

* **If using Command Prompt (CMD):**
  ```cmd
  venv\Scripts\activate.bat
  ```

*(Once activated, you will see `(venv)` at the start of your command line).*

### Step 4: Install the required Python libraries
```powershell
pip install pydantic python-dotenv google-genai
```

### Step 5: Run and test the LLM Decomposer
Run the module from the root directory:
```powershell
python -m src.capabilities.llm_decomposer
```

---

## 5. Running Unit Tests (If Applicable)

If you have unit tests inside the `tests/` folder, make sure your virtual environment `(venv)` is activated first, then run:

* **Using `unittest`:**
  ```bash
  python -m unittest discover -s tests
  ```
* **Using `pytest` (if installed):**
  ```bash
  pip install pytest
  pytest
  ```

---

## 6. Common Troubleshooting

| Error | Cause | Solution |
| :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'dotenv'` (or `pydantic` / `google`) | Your virtual environment is not activated, or packages aren't installed inside it. | Run `source venv/bin/activate` (Linux) or `.\venv\Scripts\Activate.ps1` (Windows), then run `pip install pydantic python-dotenv google-genai`. |
| `Error: Unable to locate package pydantic` | You tried installing Python packages using `sudo apt install` instead of `pip`. | Use `pip install ...` instead of `sudo apt install ...`. |
| `ModuleNotFoundError: No module named 'src'` | You ran the file directly (`python src/capabilities/llm_decomposer.py`) instead of running it as a module from the root folder. | Always run from the root project folder using `python -m src.capabilities.llm_decomposer`. |