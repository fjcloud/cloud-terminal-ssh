package app

import (
	"bufio"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

type Workshop struct {
	Password  string            `json:"password"`
	Variables map[string]string `json:"variables"`
}

type workshopContextKey struct{}

func workshopSettings(ctx context.Context) *Workshop {
	workshop, _ := ctx.Value(workshopContextKey{}).(*Workshop)
	return workshop
}

const workshopReady = "CLOUD_TERMINAL_ENV_READY"

// The command is fixed. Each environment value arrives as base64 lines only
// after the remote PTY confirms that echo is off. No value enters the command line.
const workshopCommand = `/bin/bash -c '
set -e
stty -echo
printf "%s\n" CLOUD_TERMINAL_ENV_READY
while IFS= read -r name && [[ -n "$name" ]]; do
  case "$name" in
    AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AWS_REGION|AWS_DEFAULT_REGION|AWS_SANDBOX_ACCOUNT_ID|OPENSHIFT_API_URL|OPENSHIFT_CONSOLE_URL|OPENSHIFT_CLUSTER_ADMIN_TOKEN|OPENSHIFT_API_CA_CERT) ;;
    *) exit 1 ;;
  esac
  encoded=""
  while IFS= read -r part && [[ "$part" != . ]]; do
    encoded+="$part"
  done
  [[ "$part" == . ]]
  value=$(printf "%s" "$encoded" | base64 -d && printf ".")
  export "$name=${value%.}"
done
stty echo
printf "%s\n" "Variables d’atelier chargées."
exec /bin/bash -il
'`

func (a *App) runWorkshopShell(ctx context.Context, session *ssh.Session, modes ssh.TerminalModes, workshop *Workshop) error {
	stopOnCancel := context.AfterFunc(ctx, func() { _ = session.Close() })
	defer stopOnCancel()

	session.Stdin = nil
	session.Stdout = nil
	stdin, err := session.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := session.StdoutPipe()
	if err != nil {
		return err
	}
	modes[ssh.ECHO] = 0
	if err := session.RequestPty("xterm", a.term.Rows(), a.term.Cols(), modes); err != nil {
		return fmt.Errorf("initialisation du terminal de l’atelier: %w", err)
	}
	a.term.OnResize(ctx, session.WindowChange)
	if err := session.Start(workshopCommand); err != nil {
		return err
	}

	reader := bufio.NewReader(stdout)
	timer := time.AfterFunc(10*time.Second, func() { _ = session.Close() })
	defer timer.Stop()
	for {
		line, err := reader.ReadSlice('\n')
		if err == nil && strings.TrimRight(string(line), "\r\n") == workshopReady {
			break
		}
		if len(line) > 0 {
			_, _ = a.term.Write(line)
		}
		if err != nil && err != bufio.ErrBufferFull {
			return fmt.Errorf("le bastion n’a pas confirmé le chargement de l’environnement")
		}
	}
	timer.Stop()

	for name, value := range workshop.Variables {
		if strings.ContainsAny(name, "\r\n") || strings.ContainsRune(value, 0) || len(value) > 16384 {
			return fmt.Errorf("variable d’atelier invalide")
		}
		if _, err := fmt.Fprintln(stdin, name); err != nil {
			return err
		}
		encoded := base64.StdEncoding.EncodeToString([]byte(value))
		for len(encoded) > 0 {
			size := min(1024, len(encoded))
			if _, err := fmt.Fprintln(stdin, encoded[:size]); err != nil {
				return err
			}
			encoded = encoded[size:]
		}
		if _, err := fmt.Fprintln(stdin, "."); err != nil {
			return err
		}
	}
	if _, err := fmt.Fprintln(stdin); err != nil {
		return err
	}

	a.inShell.Store(true)
	defer a.inShell.Store(false)
	go func() {
		_, _ = io.Copy(stdin, a.term)
		_ = stdin.Close()
	}()
	_, readErr := io.Copy(a.term, reader)
	if err := session.Wait(); err != nil {
		return err
	}
	return readErr
}
