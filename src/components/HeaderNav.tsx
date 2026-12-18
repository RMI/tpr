import React from "react";
import { Link } from "react-router";
import ResourcesDropdown from "./ResourcesDropdown";

const HeaderNav: React.FC = () => {
  return (
    <nav className="mt-step-2 flex items-center gap-step-1 md:mt-0">
      <Link
        to="/contact"
        className="inline-flex items-center gap-step-1 rounded-md px-step-2 py-step-1 text-body-compact-01 text-white/90 transition-colors hover:bg-white/10 hover:text-white"
      >
        Contact Us
      </Link>

      <Link
        to="/case-studies"
        className="inline-flex items-center gap-step-1 rounded-md px-step-2 py-step-1 text-body-compact-01 text-white/90 transition-colors hover:bg-white/10 hover:text-white"
      >
        Case Studies
      </Link>

      <ResourcesDropdown />
    </nav>
  );
};

export default HeaderNav;
