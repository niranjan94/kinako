# Kinako security engagement sandbox box.
#
# Adapted from Strix (github.com/usestrix/strix, containers/Dockerfile, Apache-2.0): a Kali image
# with an offensive toolkit, a non-root `pentester` sudo user, and /workspace as the working dir.
# Strix-internal glue (its proxy SDK, browser automation, custom entrypoint, and private rulesets)
# is omitted; Kinako drives terminals over `docker exec tmux` and keeps the box alive with `tail`.
# Chromium and mitmproxy ship here; the server's BoxProxy/BoxBrowser services start them per
# engagement (the proxy mints its CA at runtime, the browser drives Chromium headless through it).

# ---------------------------------------------------------------------------
# Builder stage: compile the Go tools so the Go toolchain and caches never reach the runtime image.
# ---------------------------------------------------------------------------
FROM kalilinux/kali-rolling:latest AS gobuilder

RUN apt-get update && \
  apt-get install -y kali-archive-keyring && \
  apt-get update && \
  apt-get install -y --no-install-recommends golang-go git ca-certificates

ENV GOBIN=/out/bin
ENV CGO_ENABLED=0
RUN mkdir -p /out/bin && \
  go install -v github.com/projectdiscovery/httpx/cmd/httpx@latest && \
  go install -v github.com/projectdiscovery/cvemap/cmd/vulnx@latest && \
  go install -v github.com/jaeles-project/gospider@latest && \
  go install -v github.com/projectdiscovery/interactsh/cmd/interactsh-client@latest && \
  go install -v golang.org/x/vuln/cmd/govulncheck@latest

RUN GOBIN=/out/gitleaks go install -v \
  -ldflags "-X github.com/zricethezav/gitleaks/v8/version.Version=8.30.1" \
  github.com/zricethezav/gitleaks/v8@v8.30.1

# ---------------------------------------------------------------------------
# Runtime stage
# ---------------------------------------------------------------------------
FROM kalilinux/kali-rolling:latest

LABEL org.opencontainers.image.title="Kinako security box"
LABEL org.opencontainers.image.description="Sandboxed Kali pentest environment for a Kinako security engagement"

RUN apt-get update && \
  apt-get install -y kali-archive-keyring sudo && \
  apt-get update && \
  apt-get upgrade -y

RUN useradd -m -s /bin/bash pentester && \
  usermod -aG sudo pentester && \
  echo "pentester ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers && \
  touch /home/pentester/.hushlogin

RUN mkdir -p /home/pentester/tools && \
  chown -R pentester:pentester /home/pentester/tools

RUN apt-get update && \
  apt-get install -y --no-install-recommends \
  wget curl git vim nano unzip tar \
  apt-transport-https ca-certificates gnupg lsb-release \
  software-properties-common \
  gcc libc6-dev \
  python3 python3-pip python3-venv python3-setuptools \
  net-tools dnsutils whois \
  file xxd \
  jq parallel ripgrep grep \
  less procps htop \
  tmux \
  iproute2 iputils-ping netcat-traditional \
  nmap ncat ndiff \
  sqlmap nuclei subfinder naabu ffuf \
  mitmproxy \
  nodejs npm pipx \
  golang-go \
  libcap2-bin \
  gdb \
  libnss3-tools \
  chromium fonts-liberation

RUN setcap cap_net_raw,cap_net_admin,cap_net_bind_service+eip "$(which nmap)"

# The HTTPS-interception CA is deliberately not baked into the image: one shared key across every
# engagement would be dangerous. The server's BoxProxy mints a fresh CA inside the container at
# proxy start (mitmproxy generates it in its confdir) and trusts it in the box's own stores only.

RUN curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh

USER pentester
WORKDIR /tmp

# Go tools are built in the gobuilder stage; copy the static binaries only.
COPY --from=gobuilder --chown=pentester:pentester /out/bin/ /home/pentester/go/bin/

RUN nuclei -update-templates

RUN pipx install arjun && \
  pipx install dirsearch && \
  pipx inject dirsearch 'setuptools<81' && \
  pipx install wafw00f

ENV NPM_CONFIG_PREFIX=/home/pentester/.npm-global
RUN mkdir -p /home/pentester/.npm-global

RUN npm install -g retire@latest && \
  npm install -g eslint@latest && \
  npm install -g js-beautify@latest && \
  npm install -g @ast-grep/cli@latest && \
  npm install -g tree-sitter-cli@latest && \
  npm cache clean --force && \
  ln -sf ast-grep /home/pentester/.npm-global/lib/node_modules/@ast-grep/cli/sg

WORKDIR /home/pentester/tools
RUN git clone https://github.com/ticarpi/jwt_tool.git && \
  chmod +x jwt_tool/jwt_tool.py

USER root

ARG TRUFFLEHOG_VERSION=3.99.2
RUN curl -sSfL https://raw.githubusercontent.com/trufflesecurity/trufflehog/main/scripts/install.sh \
  | sh -s -- -b /home/pentester/.local/bin "v${TRUFFLEHOG_VERSION}" && \
  chown -R pentester:pentester /home/pentester/.local
COPY --from=gobuilder /out/gitleaks/gitleaks /usr/local/bin/gitleaks

RUN apt-get install -y wapiti

USER root
RUN apt-get autoremove -y && \
  apt-get autoclean && \
  rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/* && \
  find /usr/share/locale -mindepth 1 -maxdepth 1 -type d \
  ! -name 'en' ! -name 'en_US' ! -name 'C' -exec rm -rf {} + && \
  rm -rf /usr/share/doc/* /usr/share/doc-base/* /usr/share/man/*

ENV PATH="/home/pentester/go/bin:/home/pentester/.local/bin:/home/pentester/.npm-global/bin:/app/.venv/bin:$PATH"
ENV VIRTUAL_ENV="/app/.venv"

WORKDIR /app

# Read-side addon for `mitmdump -nr <flows> -s`, so the server can list captured traffic without
# importing mitmproxy outside mitmdump's own interpreter.
COPY proxy_read_addon.py /app/proxy_read_addon.py

ENV REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt

RUN mkdir -p /workspace && chown -R pentester:pentester /workspace /app

USER pentester
RUN python3 -m venv /app/.venv && \
  /app/.venv/bin/pip install --no-cache-dir \
  requests httpx beautifulsoup4 lxml pyjwt cryptography && \
  /app/.venv/bin/pip install --no-cache-dir -r /home/pentester/tools/jwt_tool/requirements.txt && \
  printf '%s\n' \
  '#!/bin/bash' \
  'exec /app/.venv/bin/python /home/pentester/tools/jwt_tool/jwt_tool.py "$@"' \
  > /home/pentester/.local/bin/jwt_tool && \
  chmod +x /home/pentester/.local/bin/jwt_tool

# Login shells (bash -lc) source /etc/profile, which on Kali hard-resets PATH. Re-add the tool dirs
# so python3/pip resolve to the venv and the installed tools stay on PATH.
RUN printf '%s\n' \
  'export PATH="/home/pentester/go/bin:/home/pentester/.local/bin:/home/pentester/.npm-global/bin:/app/.venv/bin:$PATH"' \
  | tee -a /home/pentester/.bashrc /home/pentester/.profile >/dev/null

USER pentester
WORKDIR /workspace

# Kinako starts the box detached and drives it over `docker exec`; idle until it does.
CMD ["tail", "-f", "/dev/null"]
