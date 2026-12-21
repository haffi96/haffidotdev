FROM python:3.12-slim AS export
ENV OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 HF_HUB_OFFLINE=1
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.8.0+cpu
RUN pip install --no-cache-dir transformers==4.56.1 onnxruntime==1.32.0 onnx==1.19.1
WORKDIR /models
COPY export.py .
RUN python export.py
COPY timing.py .
RUN python timing.py
FROM scratch
COPY --from=export /models/output/ /
