package app

import (
	"context"
	"fmt"
	"sync/atomic"

	"github.com/c2FmZQ/sshterm/internal/terminal"
)

// RunBastion uses SSH Term's interactive session with one configured endpoint.
func RunBastion(ctx context.Context, cfg *Config, workshop *Workshop) error {
	if workshop != nil {
		ctx = context.WithValue(ctx, workshopContextKey{}, workshop)
	}
	connection := cfg.AutoConnect
	if connection == nil || connection.Username == "" || len(cfg.Endpoints) != 1 || len(cfg.Hosts) != 1 {
		return fmt.Errorf("a user, a relay and a host key are required")
	}
	ep, knownHost := cfg.Endpoints[0], cfg.Hosts[0]
	if ep.Name != connection.Hostname || knownHost.Name != ep.Name || knownHost.Key == "" {
		return fmt.Errorf("the relay and host key must match the configured bastion")
	}

	a := &App{
		data: appData{
			Endpoints: make(map[string]*endpoint),
			Hosts:     make(map[string]*host),
		},
		inShell: new(atomic.Bool),
	}
	a.setEndpoint(ep.Name, ep.URL, ep.Hostname)
	if err := a.addHost(knownHost.Name, knownHost.Key); err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	a.term = terminal.New(ctx, cfg.Term)
	defer a.term.Close()
	defer a.ctrlC(cancel)()
	a.term.Focus()
	return a.runSSH(ctx, connection.Username+"@"+ep.Name, "", "", false, "none", false)
}
