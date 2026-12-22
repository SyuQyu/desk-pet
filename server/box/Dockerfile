# Hana's sandbox computer (server/box/README in setup.sh): a throwaway Linux box for her scripts.
# No secrets, no access to her data; /work is the only folder that stays between runs.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates curl wget git jq bc unzip zip file \
      python3 python3-pip python3-venv python3-requests python3-bs4 python3-pandas python3-matplotlib \
      python3-docx python3-openpyxl python3-reportlab python3-pypdf poppler-utils \
      nodejs npm \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -u 1000 -m -d /home/box box
USER box
WORKDIR /work
