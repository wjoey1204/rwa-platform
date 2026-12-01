# RWA 平台：FastAPI 後端 + 靜態前端，單一容器（不用 Streamlit）
# 建置：docker build -t rwa-platform .
# 執行：docker run -p 8000:8000 rwa-platform
FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY frontend ./frontend

EXPOSE 8000
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
