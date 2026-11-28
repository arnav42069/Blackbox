"""Run the browser review acceptance against disposable BlackBox and report services."""
from argparse import ArgumentParser

from qa_command_diagnostics import main


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--installed', action='store_true', help='Use the wheel installed in this Python environment')
    raise SystemExit(main('qa_report_browser.cjs', installed=parser.parse_args().installed))
