import React from "react";
import { Link } from "react-router";
import HeaderNav from "./HeaderNav";

export const HeaderBrand: React.FC<{ to?: string }> = ({ to = "/" }) => {
  return (
    <Link
      to={to}
      className="flex items-center gap-x-step-2 group transition-all duration-300"
    >
      <div>
        <h1 className="text-xl md:text-2xl font-bold tracking-tight">
          Transition Pathways Repository
        </h1>
        <div className="mt-micro-2 flex items-center gap-step-1">
          <span className="text-label-01 text-white/80">Created by</span>
          <img
            src="/RMILogo-white.svg"
            alt="RMI logo"
            className="h-4 md:h-5 w-auto"
          />
        </div>
      </div>
    </Link>
  );
};

const Header: React.FC = () => {
  return (
    <header className="relative z-50 bg-bluespruce text-white shadow-md">
      <div className="container mx-auto px-step-3 py-step-3 flex flex-col md:flex-row justify-between items-center">
        <HeaderBrand />
        <HeaderNav />
      </div>
    </header>
  );
};

export default Header;
